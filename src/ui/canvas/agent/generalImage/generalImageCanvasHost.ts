import { compositeProductPreviewCrop, getCompositeProductPreview, projectCompositePreviewMask, restoreCompositeProduct, type CompositeProductInterior } from '@/lib/automation/generalImage/compositeProductProtection';
import { observeHistoryCommandUndo, setHistoryCommandTitle } from '@/state/history';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { isIdentityGeneralImageFrameTransform, sameFrameSize, verifyGeneralImageFrameKeep, type GeneralImageFrameKeep } from '@/lib/automation/generalImage/framing';
import { getNativePreviewOperationRaster } from '@/lib/automation/generalImage/layerProgramKeep';
import { renderNativeAssetInspectionRect, type GeneralImageRetainedMaskedAdjustment } from '@/lib/automation/generalImage/operationPlanRunner';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { GENERAL_IMAGE_REMOVAL_MAX_CROP } from '@/lib/automation/generalImage/operationRemoval';
import { generalImageRetainedFrameMatte, renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
import { GENERAL_IMAGE_UPSCALE_COPY, verifyGeneralImageUpscaleKeep, type GeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import { rememberGeneralImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';
import { Compositor } from '@/engine/Compositor';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { readDenseDataArray } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { copyGeneralImagePreviewMemo, decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels, encodeGeneralImagePixelsAsync, isValidGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  compositeAreaEditPatch,
  downsampleAreaSourceRgba,
  encodeAreaRequestMaskRgba,
  ensureFeatheredAreaMask,
  measureOutsideFeatherMaxDelta,
  planAreaEditCrop,
  sliceAreaMaskRect,
  sliceRgbaRect,
  type AreaEditCropPlan,
  type AreaEditRect,
} from '@/lib/automation/generalImage/areaEdit';
import {
  compositeLockedRegionStripsAsync,
  downsampleWholePhotoRgba,
  planWholePhotoScale,
  renderScaledPreviewWithPlan,
  resamplePermissionMaskAlpha8,
  wholePhotoDimensionsAreAdmissible,
  type WholePhotoScalePlan,
} from '@/lib/automation/generalImage/wholePhotoScale';
import {
  createCanonicalApprovedRegion,
  deriveWorkingMaskFromCanonicalRegion,
  intersectCanonicalApprovedRegion,
  inwardFeatherWeightAt,
  inwardFeatherWeights,
  PIXEL_LOCK_INWARD_FEATHER_PX,
  verifyCanonicalApprovedRegion,
  verifyDocumentPixelsAgainstCanonicalRegion,
  verifyDocumentStripsAgainstCanonicalRegion,
  type CanonicalApprovedRegion,
  type CanonicalRegionDocumentVerdict,
} from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import {
  isGeneralImageWholePhotoFlag,
  isWholePhotoEngineRegionCoverage, measureMaskEditableFraction,
  resolveGeneralImageAreaOrigin,
  verifyGeneralImageLocalProgramKeepScope,
  type GeneralImageAreaOrigin,
  type GeneralImageLocalProgramKeepConditions,
  type GeneralImageLocalProgramKeepScope,
  type GeneralImageWholePhotoFlag,
} from '@/lib/automation/generalImage/editScope';
import {
  compositeWholePhotoStripsAsync,
  downsampleWholePhotoStripsAsync,
  type PrecomputedWorkingChangePlan,
} from '@/lib/automation/generalImage/wholePhotoScaleWorkerClient';
import type { GeneralImageCompositionPlan, GeneralImageCompositionRefusal, GeneralImageStagedComposition } from '@/lib/automation/generalImage/compositionTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import type {
  GeneralImageAsset,
  GeneralImageCanvasPort,
  GeneralImageCaptureOptions,
  GeneralImageDeferredResource,
  GeneralImagePixels,
  GeneralImagePublication,
  GeneralImagePublicationForm,
  GeneralImageSourceBinding,
} from '@/lib/automation/generalImage/types';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { createAdjustmentNode, hasOp } from '@/engine/ops/registry';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { addLayer, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import type { AdjustmentParamValue } from '@/model/AdjustmentNode';
import { renderTextToPixels } from '@/lib/text/text';
import { commandPublishedForDocument, commandPublishedForWitness, liveRasterGestureSettled, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import type { PreparedNativeStage } from './generalImageNativeStage';
import { captureNativeStageAddedState, stageGeneralImageNativeAdjustment, nativeAdjustmentRetainedLayerBytes, prepareGeneralImageNativeAdjustmentResources, type GeneralImageNativeAdjustmentLayer, type NativeAdjustmentMaskResource } from './generalImageNativeAdjustmentStage';
import type { GeneralImageNativeAdjustmentStageInput } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { generalImageBindingMatches, generalImageDimensionsAreAdmissible, generalImageOverlayPixelsAreSparseAsync, generalImagePixelsAreAdmissible, generalImageSignalIsLive } from './generalImageCanvasSafety';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Capture Records and Keep Progress       — Source witness state, WeakMap caches, and live Keep progress pub/sub.
//   2. Live Preview and Strip Readers          — Screen-stage area/scaled previews and sync/async compositor strip readers.
//   3. Native Composition Helpers              — Mask coverage, text visibility, and staged layer resource lifecycles.
//   4. Source Capture                          — Feathered area crops, strip-downsampled large photos, and native captures.
//   5. Full-Resolution Candidate Publication   — Checked overlay/replacement Keep, async GPU install, and History witness.
//   6. Staged Native Compositions              — Staged native cutout/adjustment previews, publication, and cleanup.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Capture Records and Keep Progress ──────────────────────────────────────

export const GENERAL_IMAGE_KEEP_HISTORY_LABEL = 'Ask: image edit';
export const GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL = 'Ask: layered edit';

function historyTitleForGeneralImageKeep(summary: string | undefined, label: string): string | null {
  const trimmed = summary?.replace(/\s+/g, ' ').trim() ?? '';
  if (!trimmed || trimmed.toLowerCase() === label.toLowerCase()) return null;
  if (trimmed === GENERAL_IMAGE_UPSCALE_COPY.layer || /^general image\b/i.test(trimmed)) return null;
  return /^ask:/i.test(trimmed) ? trimmed : `Ask: ${trimmed}`;
}

export interface GeneralImageCanvasEnvironment {
  readonly compositor: () => Compositor | null;
  readonly generation: () => number;
}

type SourceRecord = Readonly<{
  document: WeakRef<object>;
  replacementEpoch: number;
  history: WeakRef<object>;
  bridge: LayerResourceBridge;
  compositor: Compositor;
  generation: number;
  resources: WeakRef<NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>>>;
  sourceKey: string;
}>;

type AreaCaptureRecord = Readonly<{
  plan: AreaEditCropPlan;
  cropOriginalRgba: Uint8Array;
  cropFeatherMask: Float32Array;
  requestSourceRgba: Uint8Array;
  canonicalRegion: CanonicalApprovedRegion;
  canonicalRegionKey: string;
  selectionName: string;
}>;

type ScaledCaptureRecord = {
  readonly isCurrent: () => boolean;
  readonly readOriginal: (rect: AreaEditRect) => Promise<Uint8Array | null>;
  readonly plan: WholePhotoScalePlan;
  readonly requestSourceRgba: Uint8Array;
  readonly canonicalRegion: CanonicalApprovedRegion | null;
  readonly canonicalRegionKey: string | null;
  previewBaseRgba: Uint8Array | null;
  readonly previewWidth: number;
  readonly previewHeight: number;
};

type CachedScaledChangePlan = PrecomputedWorkingChangePlan & {
  denseCandidate: Uint8Array | null;
  readonly rgbaBase64: string | null;
  readonly product?: CompositeProductInterior;
  readonly previewRgba: Uint8Array;
  pngBytes: Uint8Array | null;
};

const MAX_SCALED_PREVIEW_EDGE = 1600;
const areaCaptures = new WeakMap<GeneralImageSourceBinding, AreaCaptureRecord>();
const scaledCaptures = new WeakMap<GeneralImageSourceBinding, ScaledCaptureRecord>();
const bindingCanonicalRegionKeys = new WeakMap<GeneralImageSourceBinding, string>();
const scaledChangePlans = new WeakMap<GeneralImageSourceBinding, CachedScaledChangePlan>();

let currentKeepProgress: number | null = null;
const keepProgressListeners = new Set<(fraction: number | null) => void>();

function emitKeepProgress(fraction: number | null): void {
  const normalized = fraction === null ? null : Math.min(1, Math.max(0, fraction));
  if (normalized === currentKeepProgress) return;
  currentKeepProgress = normalized;
  for (const listener of keepProgressListeners) {
    listener(normalized);
  }
}

/** Subscribes to live full-resolution Keep progress (`0..1`, or `null` when idle). */
export function subscribeGeneralImageKeepProgress(listener: (fraction: number | null) => void): () => void {
  keepProgressListeners.add(listener);
  return () => {
    keepProgressListeners.delete(listener);
  };
}

export function getGeneralImageKeepProgress(): number | null {
  return currentKeepProgress;
}

function yieldCanvasHostSlice(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise<void>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.onmessage = null;
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>(resolve => {
    setTimeout(resolve, 0);
  });
}

function sourceDimensionsAreValidForAreaCrop(width: number, height: number): boolean {
  return wholePhotoDimensionsAreAdmissible(width, height);
}

function denseAreaCandidateBytes(
  decoded: Uint8Array,
  requestSourceRgba: Uint8Array,
  form: GeneralImagePublicationForm,
): Uint8Array {
  if (form !== 'overlay') return decoded;
  const dense = new Uint8Array(requestSourceRgba);
  for (let offset = 0; offset < decoded.length; offset += 4) {
    if (decoded[offset + 3] === 0) continue;
    dense[offset] = decoded[offset]!;
    dense[offset + 1] = decoded[offset + 1]!;
    dense[offset + 2] = decoded[offset + 2]!;
    dense[offset + 3] = decoded[offset + 3]!;
  }
  return dense;
}

async function denseAreaCandidateBytesAsync(
  decoded: Uint8Array,
  requestSourceRgba: Uint8Array,
  form: GeneralImagePublicationForm,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (signal.aborted) return null;
  if (form !== 'overlay') return decoded;
  if (decoded.byteLength <= 262_144) return denseAreaCandidateBytes(decoded, requestSourceRgba, form);
  let sliceStart = performance.now();
  const dense = new Uint8Array(requestSourceRgba);
  const chunkBytes = 1_048_576;
  for (let start = 0; start < decoded.length; start += chunkBytes) {
    const end = Math.min(decoded.length, start + chunkBytes);
    for (let offset = start; offset < end; offset += 4) {
      if (decoded[offset + 3] === 0) continue;
      dense[offset] = decoded[offset]!;
      dense[offset + 1] = decoded[offset + 1]!;
      dense[offset + 2] = decoded[offset + 2]!;
      dense[offset + 3] = decoded[offset + 3]!;
    }
    if (end < decoded.length && performance.now() - sliceStart >= 6) {
      await yieldCanvasHostSlice();
      if (signal.aborted) return null;
      sliceStart = performance.now();
    }
  }
  return dense;
}

function sameRgbaBytesFast(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  if ((a.byteOffset & 3) === 0 && (b.byteOffset & 3) === 0 && (a.byteLength & 3) === 0) {
    const len32 = a.byteLength >>> 2;
    const u32A = new Uint32Array(a.buffer, a.byteOffset, len32);
    const u32B = new Uint32Array(b.buffer, b.byteOffset, len32);
    for (let i = 0; i < len32; i += 1) {
      if (u32A[i] !== u32B[i]) return false;
    }
    return true;
  }
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// ── 2. Live Preview and Strip Readers ─────────────────────────────────────────

/**
 * Composites a candidate through the captured full-resolution feathered area mask for live canvas preview before Keep.
 * Uses the exact same linear-light composite and outside-feather preservation check that `publish` commits on Keep.
 */
export function renderGeneralImageAreaPreviewPatch(
  binding: GeneralImageSourceBinding | null | undefined,
  pixels: GeneralImagePixels,
  form: GeneralImagePublicationForm = 'replacement',
  overlay = false,
): Readonly<{ plan: AreaEditCropPlan; compositedCropRgba: Uint8Array }> | null {
  if (!binding || !generalImagePixelsAreAdmissible(pixels)) return null;
  const area = areaCaptures.get(binding) ?? null;
  if (!area || pixels.width !== area.plan.requestWidth || pixels.height !== area.plan.requestHeight) return null;
  const decoded = decodeGeneralImagePixels(pixels);
  if (!decoded) return null;
  const dense = denseAreaCandidateBytes(decoded, area.requestSourceRgba, form);
  const composite = compositeAreaEditPatch(
    area.cropOriginalRgba,
    area.cropFeatherMask,
    dense,
    area.plan.cropRect.width,
    area.plan.cropRect.height,
    pixels.width,
    pixels.height,
  );
  if (composite.outsideFeatherMaxDelta !== 0) return null;
  const size = area.plan.cropRect;
  const product = compositeProductPreviewCrop(pixels, size, { x: 0, y: 0, width: size.width, height: size.height });
  const rgba = product ? restoreCompositeProduct(
    { width: size.width, height: size.height, data: area.cropOriginalRgba },
    { width: size.width, height: size.height, data: composite.compositedCropRgba },
    product,
  ).data : composite.compositedCropRgba;
  if (overlay) {
    let eligible = true;
    for (let index = 0; index < rgba.length; index += 4) {
      const same = rgba[index] === area.cropOriginalRgba[index] && rgba[index + 1] === area.cropOriginalRgba[index + 1]
        && rgba[index + 2] === area.cropOriginalRgba[index + 2] && rgba[index + 3] === area.cropOriginalRgba[index + 3];
      if (!same && (rgba[index + 3] !== 255 || area.cropOriginalRgba[index + 3] !== 255)) { eligible = false; break; }
    }
    // An overlay cannot erase alpha; those edits retain the replacement preview.
    if (eligible) for (let index = 0; index < rgba.length; index += 4) {
      if (rgba[index] === area.cropOriginalRgba[index] && rgba[index + 1] === area.cropOriginalRgba[index + 1]
        && rgba[index + 2] === area.cropOriginalRgba[index + 2] && rgba[index + 3] === area.cropOriginalRgba[index + 3]) rgba.fill(0, index, index + 4);
    }
  }
  return Object.freeze({ plan: area.plan, compositedCropRgba: rgba });
}

/**
 * Composites a scaled whole-photo candidate onto its screen-stage (`<= 1600px`) preview buffer before Keep,
 * preserving crisp original background detail and soft feathered joins without mutating document pixels or History.
 */
export function renderGeneralImageScaledPreview(
  binding: GeneralImageSourceBinding | null | undefined,
  pixels: GeneralImagePixels,
  form: GeneralImagePublicationForm = 'replacement',
): Readonly<{ plan: WholePhotoScalePlan; previewRgba: Uint8Array; width: number; height: number }> | null {
  if (!binding || !generalImagePixelsAreAdmissible(pixels)) return null;
  const scaled = scaledCaptures.get(binding) ?? null;
  if (!scaled || pixels.width !== scaled.plan.requestWidth || pixels.height !== scaled.plan.requestHeight) return null;
  const decoded = decodeGeneralImagePixels(pixels);
  if (!decoded) return null;
  const dense = denseAreaCandidateBytes(decoded, scaled.requestSourceRgba, form);
  const product = getCompositeProductPreview(pixels);
  const cached = scaledChangePlans.get(binding);
  if (cached && cached.product === product && ((form === 'replacement' && cached.rgbaBase64 === pixels.rgbaBase64) || (cached.denseCandidate !== null && sameRgbaBytesFast(cached.denseCandidate, dense)))) {
    return Object.freeze({
      plan: scaled.plan,
      previewRgba: cached.previewRgba,
      width: scaled.previewWidth,
      height: scaled.previewHeight,
    });
  }
  const previewBaseRgba = scaled.previewBaseRgba ?? (
    scaled.previewBaseRgba = downsampleWholePhotoRgba(
      scaled.requestSourceRgba,
      scaled.plan.requestWidth,
      scaled.plan.requestHeight,
      scaled.previewWidth,
      scaled.previewHeight,
    )
  );
  const rendered = renderScaledPreviewWithPlan(
    previewBaseRgba,
    scaled.previewWidth,
    scaled.previewHeight,
    scaled.requestSourceRgba,
    dense,
    pixels.width,
    pixels.height,
    true,
    product && projectCompositePreviewMask(product, { width: scaled.previewWidth, height: scaled.previewHeight }),
  );
  if (!rendered) return null;
  scaledChangePlans.set(
    binding,
    {
      denseCandidate: dense.slice(),
      rgbaBase64: form === 'replacement' ? pixels.rgbaBase64 : null,
      ...(product ? { product } : {}),
      previewRgba: rendered.previewRgba,
      pngBytes: null,
      changeWeights: rendered.changePlan.changeWeights,
      detailWeights: rendered.changePlan.detailWeights,
      activeWorkingBounds: rendered.changePlan.activeWorkingBounds,
    },
  );
  return Object.freeze({
    plan: scaled.plan,
    previewRgba: rendered.previewRgba,
    width: scaled.previewWidth,
    height: scaled.previewHeight,
  });
}

/** A bounded native-detail patch uses Keep's source and compositor without publishing or reading the full photo. */
export async function renderGeneralImageNativePreviewPngAsync(
  binding: GeneralImageSourceBinding,
  pixels: GeneralImagePixels,
  rect: AreaEditRect,
): Promise<Uint8Array | null> {
  const scaled = scaledCaptures.get(binding);
  if (!scaled || pixels.width !== scaled.plan.requestWidth || pixels.height !== scaled.plan.requestHeight || !isValidGeneralImagePixels(pixels)
    || ![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1
    || rect.width > MAX_SCALED_PREVIEW_EDGE || rect.height > MAX_SCALED_PREVIEW_EDGE || rect.x + rect.width > scaled.plan.documentWidth || rect.y + rect.height > scaled.plan.documentHeight) return null;
  const original = await scaled.readOriginal(rect);
  if (!original) return null;
  const { preparePixelsInWorker } = await import('@/lib/automation/generalImage/pixelPreparationClient');
  const size = { width: scaled.plan.documentWidth, height: scaled.plan.documentHeight };
  const operationRaster = getNativePreviewOperationRaster(pixels);
  if (operationRaster) {
    const replayed = await renderNativeAssetInspectionRect({
      operationRaster,
      nativeSize: size,
      rect,
      originalRect: original,
      readNativeRect: roi => scaled.readOriginal(roi),
    });
    if (replayed) {
      return preparePixelsInWorker({ kind: 'png', width: rect.width, height: rect.height, rgba: replayed });
    }
  }
  const product = compositeProductPreviewCrop(pixels, size, rect);
  return preparePixelsInWorker({ kind: 'nativeScaled', original, source: scaled.requestSourceRgba, candidate: pixels,
    documentWidth: size.width, documentHeight: size.height, rect, ...(product ? { product } : {}) });
}

/** The pair reads one native source region and applies the same reconstruction as Keep, with no History command. */
export async function renderGeneralImageInspectionPair(
  capture: GeneralImageCapture, pixels: GeneralImagePixels, rect: AreaEditRect,
): Promise<Readonly<{ before: Uint8Array; after: Uint8Array }> | null> {
  const scaled = scaledCaptures.get(capture.binding);
  if (!scaled || rect.width > MAX_SCALED_PREVIEW_EDGE || rect.height > MAX_SCALED_PREVIEW_EDGE
    || ![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger)
    || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1
    || rect.x + rect.width > scaled.plan.documentWidth || rect.y + rect.height > scaled.plan.documentHeight
    || pixels.width !== scaled.plan.requestWidth || pixels.height !== scaled.plan.requestHeight || !isValidGeneralImagePixels(pixels)) return null;
  const original = await scaled.readOriginal(rect);
  if (!original) return null;
  const { preparePixelsInWorker } = await import('@/lib/automation/generalImage/pixelPreparationClient');
  const before = await preparePixelsInWorker({ kind: 'png', width: rect.width, height: rect.height, rgba: original.slice() });
  const size = { width: scaled.plan.documentWidth, height: scaled.plan.documentHeight };
  const operationRaster = getNativePreviewOperationRaster(pixels);
  let after: Uint8Array | null = null;
  if (operationRaster) {
    const replayed = await renderNativeAssetInspectionRect({
      operationRaster,
      nativeSize: size,
      rect,
      originalRect: original,
      readNativeRect: roi => scaled.readOriginal(roi),
    });
    if (replayed) {
      after = await preparePixelsInWorker({ kind: 'png', width: rect.width, height: rect.height, rgba: replayed });
    }
  }
  if (!after) {
    const product = compositeProductPreviewCrop(pixels, size, rect);
    after = await preparePixelsInWorker({ kind: 'nativeScaled', original, source: scaled.requestSourceRgba, candidate: pixels,
      documentWidth: size.width, documentHeight: size.height, rect, ...(product ? { product } : {}) });
  }
  return before && after && scaled.isCurrent() ? { before, after } : null;
}

const pendingScaledPreviews = new WeakMap<GeneralImageSourceBinding, {
  width: number;
  height: number;
  rgbaBase64: string;
  encodePng: boolean;
  product?: CompositeProductInterior;
  result: Promise<import('@/lib/automation/generalImage/pixelPreparation').ScaledPreviewPreparation | null>;
}>();

/** The live draft uses the same exact composition and Keep plan without occupying the UI thread. */
export async function renderGeneralImageScaledPreviewAsync(
  binding: GeneralImageSourceBinding,
  pixels: GeneralImagePixels,
): Promise<Readonly<{ previewRgba: Uint8Array; width: number; height: number }> | null> {
  const { canPreparePixelsInWorker, preparePixelsInWorker } = await import('@/lib/automation/generalImage/pixelPreparationClient');
  if (!canPreparePixelsInWorker()) return renderGeneralImageScaledPreview(binding, pixels);
  const scaled = scaledCaptures.get(binding);
  if (!scaled || pixels.width !== scaled.plan.requestWidth || pixels.height !== scaled.plan.requestHeight || !isValidGeneralImagePixels(pixels)) return null;
  const product = getCompositeProductPreview(pixels);
  const cached = scaledChangePlans.get(binding);
  if (cached && cached.rgbaBase64 === pixels.rgbaBase64 && cached.product === product) {
    return { previewRgba: cached.previewRgba, width: scaled.previewWidth, height: scaled.previewHeight };
  }
  let pending = pendingScaledPreviews.get(binding);
  if (!pending || pending.width !== pixels.width || pending.height !== pixels.height || pending.rgbaBase64 !== pixels.rgbaBase64 || pending.product !== product) {
    const candidateSnapshot = { width: pixels.width, height: pixels.height, rgbaBase64: pixels.rgbaBase64 };
    pending = {
      width: pixels.width,
      height: pixels.height,
      rgbaBase64: pixels.rgbaBase64,
      ...(product ? { product } : {}),
      encodePng: false,
      result: preparePixelsInWorker({
        kind: 'scaled',
        overlay: true,
        base: scaled.previewBaseRgba,
        width: scaled.previewWidth,
        height: scaled.previewHeight,
        source: scaled.requestSourceRgba,
        candidate: candidateSnapshot,
        requestWidth: pixels.width,
        requestHeight: pixels.height,
        ...(product ? { protectedAlpha: projectCompositePreviewMask(product, { width: scaled.previewWidth, height: scaled.previewHeight }) } : {}),
      }),
    };
    pendingScaledPreviews.set(binding, pending);
  }
  const rendered = await pending.result;
  if (!rendered || scaledCaptures.get(binding) !== scaled) return null;
  scaledChangePlans.set(binding, {
    denseCandidate: null,
    rgbaBase64: pixels.rgbaBase64,
    ...(product ? { product } : {}),
    previewRgba: rendered.previewRgba,
    pngBytes: rendered.pngBytes ?? null,
    changeWeights: rendered.changePlan.changeWeights,
    detailWeights: rendered.changePlan.detailWeights,
    activeWorkingBounds: rendered.changePlan.activeWorkingBounds,
  });
  return { previewRgba: rendered.previewRgba, width: scaled.previewWidth, height: scaled.previewHeight };
}

/** Single-pass worker composition + fast lossless PNG encoding for the live screen-stage draft preview. */
export async function renderGeneralImageScaledPreviewPngAsync(
  binding: GeneralImageSourceBinding,
  pixels: GeneralImagePixels,
): Promise<Uint8Array | null> {
  const [{ canPreparePixelsInWorker, preparePixelsInWorker }, { encodeGeneralImagePng }] = await Promise.all([
    import('@/lib/automation/generalImage/pixelPreparationClient'),
    import('@/lib/automation/generalImage/pixels'),
  ]);
  if (!canPreparePixelsInWorker()) {
    const rendered = renderGeneralImageScaledPreview(binding, pixels);
    return rendered ? encodeGeneralImagePng(rendered.width, rendered.height, rendered.previewRgba) : null;
  }
  const scaled = scaledCaptures.get(binding);
  if (!scaled || pixels.width !== scaled.plan.requestWidth || pixels.height !== scaled.plan.requestHeight || !isValidGeneralImagePixels(pixels)) return null;
  const product = getCompositeProductPreview(pixels);
  const cached = scaledChangePlans.get(binding);
  if (cached && cached.rgbaBase64 === pixels.rgbaBase64 && cached.product === product) {
    if (cached.pngBytes) return cached.pngBytes;
    const pngBytes = await encodeGeneralImagePng(scaled.previewWidth, scaled.previewHeight, cached.previewRgba);
    cached.pngBytes = pngBytes;
    return pngBytes;
  }
  let pending = pendingScaledPreviews.get(binding);
  if (!pending || pending.width !== pixels.width || pending.height !== pixels.height || pending.rgbaBase64 !== pixels.rgbaBase64 || pending.product !== product || !pending.encodePng) {
    const candidateSnapshot = { width: pixels.width, height: pixels.height, rgbaBase64: pixels.rgbaBase64 };
    pending = {
      width: pixels.width,
      height: pixels.height,
      rgbaBase64: pixels.rgbaBase64,
      ...(product ? { product } : {}),
      encodePng: true,
      result: preparePixelsInWorker({
        kind: 'scaled',
        overlay: true,
        base: scaled.previewBaseRgba,
        width: scaled.previewWidth,
        height: scaled.previewHeight,
        source: scaled.requestSourceRgba,
        candidate: candidateSnapshot,
        requestWidth: pixels.width,
        requestHeight: pixels.height,
        ...(product ? { protectedAlpha: projectCompositePreviewMask(product, { width: scaled.previewWidth, height: scaled.previewHeight }) } : {}),
        encodePng: true,
      }),
    };
    pendingScaledPreviews.set(binding, pending);
  }
  const rendered = await pending.result;
  if (!rendered || scaledCaptures.get(binding) !== scaled) return null;
  const pngBytes = rendered.pngBytes ?? await encodeGeneralImagePng(scaled.previewWidth, scaled.previewHeight, rendered.previewRgba);
  scaledChangePlans.set(binding, {
    denseCandidate: null,
    rgbaBase64: pixels.rgbaBase64,
    ...(product ? { product } : {}),
    previewRgba: rendered.previewRgba,
    pngBytes,
    changeWeights: rendered.changePlan.changeWeights,
    detailWeights: rendered.changePlan.detailWeights,
    activeWorkingBounds: rendered.changePlan.activeWorkingBounds,
  });
  return pngBytes;
}

const KEEP_SOURCE_STRIP_BYTES = 8 * 1024 * 1024;

/** Rows per full-width strip when Keep reads the native composite. */
function keepSourceStripRows(width: number): number {
  return Math.max(1, Math.floor(KEEP_SOURCE_STRIP_BYTES / (Math.max(1, width) * 4)));
}

function createDocumentRectReaderAsync(compositor: Compositor, document: Document, signal: AbortSignal) {
  let fallbackFull: { width: number; height: number; data: Uint8Array } | null = null;
  return async (rect: AreaEditRect): Promise<Uint8Array> => {
    const out = await readPixelOnlyDocumentOutput('general-image-capture', document, async (target) => {
      const asyncRegionReader = (compositor as Compositor & {
        readCompositeRegionPixelsSrgbAsync?: (
          doc: Document,
          r: { x: number; y: number; w: number; h: number },
          sig?: AbortSignal,
        ) => Promise<{ width: number; height: number; data: Uint8Array } | null>;
      }).readCompositeRegionPixelsSrgbAsync;
      if (typeof asyncRegionReader === 'function') {
        const region = await asyncRegionReader.call(
          compositor,
          target,
          { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
          signal,
        );
        if (region) return region;
        if (signal.aborted) throw new Error('Composite strip readback aborted.');
      }
      const regionReader = (compositor as Compositor & {
        readCompositeRegionPixelsSrgb?: (doc: Document, r: { x: number; y: number; w: number; h: number }) => { width: number; height: number; data: Uint8Array } | null;
      }).readCompositeRegionPixelsSrgb;
      if (typeof regionReader === 'function') {
        const region = regionReader.call(compositor, target, {
          x: rect.x,
          y: rect.y,
          w: rect.width,
          h: rect.height,
        });
        if (region) return region;
      }
      if (!fallbackFull) {
        fallbackFull = compositor.readCompositePixelsSrgb(target);
      }
      if (fallbackFull.width !== target.width || fallbackFull.height !== target.height) {
        throw new Error('Composite dimensions did not match document.');
      }
      return {
        width: rect.width,
        height: rect.height,
        data: sliceRgbaRect(fallbackFull.data, target.width, rect),
      };
    });
    checkedRgba8BufferByteLength(out.width, out.height, 'General image strip');
    if (out.width !== rect.width || out.height !== rect.height || out.data.byteLength !== rect.width * rect.height * 4) {
      throw new Error('Composite strip dimensions did not match requested rectangle.');
    }
    return out.data;
  };
}

// ── 3. Native Composition Helpers ─────────────────────────────────────────────

type CompositionLayer = GeneralImageNativeAdjustmentLayer;
type VerifiedCanonicalKeep = Readonly<{
  canonicalRegionKey: string;
  canonicalRegion: CanonicalApprovedRegion;
  verdict: CanonicalRegionDocumentVerdict;
}>;
type VerifiedLocalProgramKeep = Readonly<{
  localProgramScope: GeneralImageLocalProgramKeepScope;
  localProgramKeep: GeneralImageLocalProgramKeepConditions;
}>;

/**
 * Closed authorization union required by the single Keep commit boundary.
 * A publication must establish the approved region or an authorized whole-photo operation.
 * The enlargement receipt binds a gated raster to the original full photo.
 */
type VerifiedKeepScope =
  | Readonly<{ kind: 'keep-local-upscale'; receipt: GeneralImageUpscaleKeep }>
  | Readonly<{
      kind: 'keep-local-frame';
      receipt: GeneralImageFrameKeep;
      output: { width: number; height: number };
      canonical?: VerifiedCanonicalKeep;
      localProgram?: VerifiedLocalProgramKeep;
    }>
  | (Readonly<{ kind: 'canonical-region' }> & VerifiedCanonicalKeep)
  | Readonly<{
      kind: 'whole-photo';
      wholePhotoScope: GeneralImageWholePhotoFlag;
    }>
  | (Readonly<{ kind: 'keep-local-program' }> & VerifiedLocalProgramKeep);

type StagedComposition = Readonly<{
  binding: GeneralImageSourceBinding;
  capture: SourceRecord;
  compositor: Compositor;
  bridge: LayerResourceBridge;
  document: Document;
  plan: GeneralImageCompositionPlan | null;
  prepared?: PreparedNativeStage;
  publicationForm?: 'overlay' | 'replacement';
  source: GeneralImageAsset;
  layers: readonly CompositionLayer[];
  witnesses: readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[];
  pixels: GeneralImagePixels;
  allocationBytes: number;
  areaEdit: boolean;
  canonicalRegionKey: string | null;
  wholePhotoScope: GeneralImageWholePhotoFlag | null;
}>;

type DeferredRegion = Readonly<{ pixels: GeneralImagePixels; region: CanonicalApprovedRegion; origin: GeneralImageAreaOrigin }>;
type DeferredComposition = Pick<StagedComposition, 'source' | 'pixels' | 'layers' | 'plan' | 'publicationForm' | 'areaEdit' | 'wholePhotoScope' | 'allocationBytes'>
  & Readonly<{ native: boolean; restoreRegion: GeneralImageDeferredResource | null }>;
/**
 * The port that issued each binding. A deferred region or draft is restored by the port that captured the photo for
 * Keep, under that port's own checks. A canvas that mounted again has a new port: restoring through the port that
 * deferred the resource cannot see the new capture, and would put the region in a store no Keep reads.
 */
const deferredRestorers = new WeakMap<object, Readonly<{
  region(deferred: DeferredRegion, binding: GeneralImageSourceBinding, signal: AbortSignal): Promise<string | null>;
  composition(deferred: DeferredComposition, binding: GeneralImageSourceBinding, signal: AbortSignal): Promise<string | null>;
}>>();

function stagedCompositionDocument(target: Document, layers: readonly CompositionLayer[], hideOriginalRoots: boolean): Document {
  const base = hideOriginalRoots
    ? { ...target, layers: target.layers.map(layer => layer.parentId === null ? { ...layer, visible: false } : layer) }
    : target;
  return { ...layers.reduce((draft, item) => addLayer(draft, item.layer), base), revision: target.revision };
}

function preparedNativeHistoryCallbacks(prepared: PreparedNativeStage, bridge: LayerResourceBridge) {
  const currentBridge = () => {
    if (useEditorStore.getState().resourceBridge !== bridge) throw new Error('Native stage history resource host changed.');
  };
  return {
    redo: () => { currentBridge(); prepared.redoResources(); }, undo: () => { currentBridge(); prepared.undoResources(); },
    options: { disposeRetainedSnapshots: () => prepared.retire(), resourceReplayRecovery: {
      compensateRedo: () => { currentBridge(); prepared.recoverBefore(); prepared.verifyHistoryBefore(); },
      compensateUndo: () => { currentBridge(); prepared.recoverAfter(); prepared.verifyHistoryAfter(); },
      verifyPublishedRedo: () => { currentBridge(); prepared.verifyHistoryAfter(); },
      verifyPublishedUndo: () => { currentBridge(); prepared.verifyHistoryBefore(); },
    } },
  };
}

/** Staging is bounded independently of task assets: previews and temporary GPU resources are never project data. */
const MAX_STAGED_COMPOSITIONS = 2;
const MAX_STAGED_COMPOSITION_BYTES = 192 * 1024 * 1024;

function maskCoverage(resource: GeneralImageRegionResource, source: GeneralImageAsset, protectionMask: GeneralImageAsset | null, restrictToProtection = true): Float32Array | null {
  if (resource.sourceAssetId !== source.id || resource.width !== source.width || resource.height !== source.height) return null;
  const raw = decodeGeneralImageBytes(resource.alpha8Base64, source.width * source.height);
  if (!raw) return null;
  const support = protectionMask ? decodeGeneralImagePixels(protectionMask) : null;
  if (protectionMask && (!support || protectionMask.width !== source.width || protectionMask.height !== source.height)) return null;
  const coverage = new Float32Array(raw.length);
  // Native mask upload uses the opposite row origin from task alpha and source pixels.
  for (let y = 0; y < source.height; y += 1) {
    const inputRow = y * source.width;
    const outputRow = (source.height - 1 - y) * source.width;
    for (let x = 0; x < source.width; x += 1) {
      const index = inputRow + x;
      const permitted = restrictToProtection && support ? (support[index * 4 + 3] ?? 0) / 255 : 1;
      coverage[outputRow + x] = raw[index]! / 255 * permitted;
    }
  }
  return coverage;
}

/** Native compositions may move or reveal pixels, so their rendered preview is verified through the shared canonical-region verifier. */
function previewRespectsProtection(
  source: GeneralImageAsset,
  preview: GeneralImagePixels,
  canonicalRegion: CanonicalApprovedRegion | null,
): boolean {
  if (!canonicalRegion) return true;
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(preview);
  if (!before || !after || before.length !== after.length) return false;
  return verifyDocumentPixelsAgainstCanonicalRegion({
    beforeDocumentRgba: before,
    afterDocumentRgba: after,
    canonicalRegion,
  }).ok;
}

function compositionLayerBytes(layers: readonly CompositionLayer[]): number {
  return nativeAdjustmentRetainedLayerBytes(layers);
}

function predictedCompositionBytes(plan: GeneralImageCompositionPlan, source: GeneralImageAsset): number | null {
  const pixelCount = source.width * source.height;
  if (!Number.isSafeInteger(pixelCount) || pixelCount < 1) return null;
  // UTF-16 accounting is conservative for retained base64 source/preview strings.
  const sourceAndPreview = source.rgbaBase64.length * 4;
  const layerBytesPerPixel = plan.kind === 'text-behind-subject' ? 12 : plan.kind === 'masked-adjustment' ? 4 : 8;
  const total = sourceAndPreview + pixelCount * layerBytesPerPixel;
  return Number.isSafeInteger(total) ? total : null;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

/** The staged recipe is detached from caller-owned proposal objects before resource allocation. */
function clonePlan(plan: GeneralImageCompositionPlan): GeneralImageCompositionPlan {
  if (plan.kind === 'masked-adjustment') {
    if (plan.adjustment === 'hue-saturation') {
      return Object.freeze({ ...plan, values: Object.freeze({
        hue: Object.freeze([...plan.values.hue]),
        saturation: Object.freeze([...plan.values.saturation]),
        lightness: Object.freeze([...plan.values.lightness]),
        overlap: plan.values.overlap,
      }) });
    }
    if (plan.adjustment === 'color-balance') {
      return Object.freeze({ kind: 'masked-adjustment', regionId: plan.regionId, adjustment: plan.adjustment, name: plan.name, values: Object.freeze({
        cyanRed: Object.freeze([plan.values.cyanRed[0], plan.values.cyanRed[1], plan.values.cyanRed[2]] as const),
        magentaGreen: Object.freeze([plan.values.magentaGreen[0], plan.values.magentaGreen[1], plan.values.magentaGreen[2]] as const),
        yellowBlue: Object.freeze([plan.values.yellowBlue[0], plan.values.yellowBlue[1], plan.values.yellowBlue[2]] as const),
        preserveLuminosity: plan.values.preserveLuminosity,
      }) });
    }
    if (plan.adjustment === 'brightness-contrast') {
      return Object.freeze({ kind: 'masked-adjustment', regionId: plan.regionId, adjustment: plan.adjustment, name: plan.name, values: Object.freeze({ brightness: plan.values.brightness, contrast: plan.values.contrast }) });
    }
    return Object.freeze({ kind: 'masked-adjustment', regionId: plan.regionId, adjustment: plan.adjustment, name: plan.name, values: Object.freeze({ stdDevX: plan.values.stdDevX, stdDevY: plan.values.stdDevY }) });
  }
  return Object.freeze({ ...plan });
}

function adjustmentValuesAreNative(plan: Extract<GeneralImageCompositionPlan, { kind: 'masked-adjustment' }>): boolean {
  if (plan.adjustment === 'color-balance') {
    return plan.values.preserveLuminosity === true && [plan.values.cyanRed, plan.values.magentaGreen, plan.values.yellowBlue].every(value => {
      const range = readDenseDataArray(value, 3);
      return range?.length === 3 && range.every(channel => typeof channel === 'number' && Number.isFinite(channel) && channel >= -1 && channel <= 1);
    });
  }
  if (plan.adjustment === 'brightness-contrast') return Number.isFinite(plan.values.brightness) && Number.isFinite(plan.values.contrast);
  if (plan.adjustment === 'gaussian-blur') return Number.isFinite(plan.values.stdDevX) && Number.isFinite(plan.values.stdDevY) && plan.values.stdDevX >= 0 && plan.values.stdDevY >= 0;
  const ranges = [plan.values.hue, plan.values.saturation, plan.values.lightness];
  return ranges.every(range => range.length === 7 && range.every(value => Number.isFinite(value) && value >= -1 && value <= 1))
    && Number.isFinite(plan.values.overlap) && plan.values.overlap >= 0 && plan.values.overlap <= 1;
}

function hasEffectiveSupport(coverage: Float32Array): boolean {
  return coverage.some(value => value > 0);
}

function textVisibility(
  glyphs: Uint8Array, source: Uint8Array, region: GeneralImageRegionResource, protectionMask: GeneralImageAsset | null,
): GeneralImageCompositionRefusal | null | undefined {
  const raw = decodeGeneralImageBytes(region.alpha8Base64, region.width * region.height);
  const allowed = protectionMask ? decodeGeneralImagePixels(protectionMask) : null;
  if (!raw || glyphs.length !== source.length || glyphs.length !== raw.length * 4
    || (protectionMask !== null && (!allowed || allowed.length !== source.length))) return undefined;
  let glyphAlphaSum = 0;
  let visibleAlphaSum = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const offset = index * 4 + 3;
    const glyphAlpha = glyphs[offset]! / 255;
    glyphAlphaSum += glyphAlpha;
    visibleAlphaSum += glyphAlpha * (1 - source[offset]! / 255 * raw[index]! / 255) * (allowed ? allowed[offset]! / 255 : 1);
  }
  if (visibleAlphaSum > 0) return null;
  return Object.freeze({ kind: 'refused', reason: 'text-not-visible', textVisibility: Object.freeze({
    glyphAlphaSum, visibleAlphaSum, visibleFraction: glyphAlphaSum === 0 ? 0 : visibleAlphaSum / glyphAlphaSum,
  }) });
}

/** A lazy canvas host that retains native resource and history authority. */
export function createGeneralImageCanvasPort(environment: GeneralImageCanvasEnvironment): GeneralImageCanvasPort {
  let nextSourceKey = 1;
  let nextStagedComposition = 1;
  let nextCanonicalRegion = 1;
  let stagedCompositionBytes = 0;
  const captureRecords = new WeakMap<object, SourceRecord>();
  const captures = Object.freeze({
    get: (binding: object) => captureRecords.get(binding),
    set: (binding: object, record: SourceRecord) => { captureRecords.set(binding, record); deferredRestorers.set(binding, restoreDeferred); },
  });
  const capturePixels = new WeakMap<GeneralImageSourceBinding, GeneralImagePixels>();
  const fullPhotoPixels = new WeakMap<GeneralImageSourceBinding, GeneralImagePixels>();
  const canonicalRegionStore = new Map<string, Readonly<{ documentId: string; region: CanonicalApprovedRegion; origin: GeneralImageAreaOrigin }>>();
  const storeCanonicalRegion = (documentId: string, region: CanonicalApprovedRegion, origin: GeneralImageAreaOrigin = 'engine'): string => {
    const resolvedOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(origin);
    const key = `canonical-region-${nextCanonicalRegion++}-${region.sha256.slice(0, 12)}`;
    canonicalRegionStore.set(key, Object.freeze({ documentId, region, origin: resolvedOrigin }));
    while (canonicalRegionStore.size > 256) {
      const oldest = canonicalRegionStore.keys().next().value;
      if (oldest === undefined) break;
      canonicalRegionStore.delete(oldest);
    }
    return key;
  };
  const isWholePhotoCanonicalRegion = (region: CanonicalApprovedRegion): boolean =>
    isWholePhotoEngineRegionCoverage(region.editablePixels / (region.width * region.height));
  const canonicalRegionRequiresWholePhotoGrant = (
    stored: Readonly<{ region: CanonicalApprovedRegion; origin: GeneralImageAreaOrigin }>,
  ): boolean => (
    stored.origin !== 'person'
    && isWholePhotoCanonicalRegion(stored.region)
  );
  /**
   * Single internal commit boundary for every Keep path in this host.
   * Requires the verified scope associated with the candidate and its captured source.
   */
  const commitKeepDocument = (input: Readonly<{
    label: string;
    target: Document;
    draft: Document;
    redo: () => void;
    undo: () => void;
    bytes: number;
    options?: Parameters<ReturnType<typeof useEditorStore.getState>['commitCompletedDocumentResourceCommand']>[7];
    scope: VerifiedKeepScope;
  }>) => {
    const canonical = input.scope.kind === 'canonical-region' ? input.scope
      : input.scope.kind === 'keep-local-frame' ? input.scope.canonical : undefined;
    const localProgram = input.scope.kind === 'keep-local-program' ? input.scope
      : input.scope.kind === 'keep-local-frame' ? input.scope.localProgram : undefined;
    if (localProgram && !verifyGeneralImageLocalProgramKeepScope(localProgram.localProgramScope, localProgram.localProgramKeep)) {
      throw new Error('Keep refused: local-program scope is not verified.');
    }
    if (canonical) {
      const { canonicalRegionKey, canonicalRegion, verdict } = canonical;
      if (
        typeof canonicalRegionKey !== 'string'
        || canonicalRegionKey.length === 0
        || !verdict.ok
        || verdict.outsideChangedPixels !== 0
        || verdict.outsideMaxDelta !== 0
        || verdict.canonicalRegionSha256 !== canonicalRegion.sha256
      ) {
        throw new Error('Keep refused: canonical region verdict is not verified.');
      }
    }
    if (input.scope.kind === 'keep-local-upscale') {
      const { receipt } = input.scope;
      const source = fullPhotoPixels.get(receipt.binding);
      if (!source || source.width !== input.target.width || source.height !== input.target.height
        || !verifyGeneralImageUpscaleKeep(receipt, receipt.binding, source, receipt.pixels)
        || input.draft.width !== receipt.pixels.width || input.draft.height !== receipt.pixels.height) {
        throw new Error('Keep refused: the local enlargement receipt is invalid.');
      }
    } else if (input.scope.kind === 'keep-local-frame') {
      const { receipt, output } = input.scope;
      const source = capturePixels.get(receipt.binding);
      if (!source || !verifyGeneralImageFrameKeep(receipt, receipt.binding, source, receipt.pixels)
        || !sameFrameSize(input.draft, output) || !sameFrameSize(output, receipt.requestedSize ?? input.target)) {
        throw new Error('Keep refused: the local framing receipt is invalid.');
      }
    } else if (input.scope.kind === 'whole-photo' && !isGeneralImageWholePhotoFlag(input.scope.wholePhotoScope)) {
      throw new Error('Keep refused: whole-photo scope is not authorized.');
    }
    return useEditorStore.getState().commitCompletedDocumentResourceCommand(
      input.label,
      input.target,
      input.draft,
      input.redo,
      input.undo,
      undefined,
      input.bytes,
      input.options,
    );
  };
  const stagedCompositions = new Map<string, StagedComposition>();
  const pendingReleases = new Map<string, Set<string>>();
  const nativeOrphans = new Map<object, Readonly<{ cleanup: () => boolean; bytes: number }>>();
  const retryNativeOrphans = () => {
    for (const [key, orphan] of nativeOrphans) {
      if (orphan.cleanup()) { nativeOrphans.delete(key); stagedCompositionBytes = Math.max(0, stagedCompositionBytes - orphan.bytes); }
    }
  };
  const forgetStagedComposition = (stagedId: string): StagedComposition | null => {
    const staged = stagedCompositions.get(stagedId) ?? null;
    if (!staged) return null;
    stagedCompositions.delete(stagedId);
    pendingReleases.delete(stagedId);
    stagedCompositionBytes = Math.max(0, stagedCompositionBytes - staged.allocationBytes);
    return staged;
  };
  const resourceWitnesses = new WeakMap<object, Readonly<{
    compositor: Compositor;
    witness: NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>>;
  }>>();
  let currentSource: SourceRecord | null = null;
  let preparedWholePhoto: { key: string; capture: GeneralImageCapture } | null = null;
  const resourceWitnessFor = (document: Document, compositor: Compositor): NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>> | null => {
    const retained = resourceWitnesses.get(document);
    if (retained?.compositor === compositor && compositor.documentResourceWitnessMatches(retained.witness)) return retained.witness;
    const witness = compositor.captureDocumentResourceWitness(document);
    if (!witness) return null;
    resourceWitnesses.set(document, Object.freeze({ compositor, witness }));
    return witness;
  };
  const sourceResourcesMatch = (record: SourceRecord, document: object): boolean => {
    const resources = record.resources.deref();
    return record.document.deref() === document && resources !== undefined && record.compositor.documentResourceWitnessMatches(resources);
  };
  const sourceIsCurrent = (record: SourceRecord, state: ReturnType<typeof useEditorStore.getState>, compositor: Compositor, generation: number): boolean => {
    const document = state.document;
    const history = record.history.deref();
    return document !== null && history !== undefined && state.history === history
      && state.documentReplacementEpoch === record.replacementEpoch && state.resourceBridge === record.bridge
      && compositor === record.compositor && generation === record.generation && sourceResourcesMatch(record, document);
  };
  const liveCapture = (binding: GeneralImageSourceBinding) => {
    const state = useEditorStore.getState();
    const target = state.document, bridge = state.resourceBridge, compositor = environment.compositor();
    const capture = captures.get(binding);
    return target && bridge && compositor && capture
      && generalImageBindingMatches(binding, target, environment.generation())
      && sourceIsCurrent(capture, state, compositor, environment.generation())
      ? { target, bridge, compositor, capture, history: state.history }
      : null;
  };
  const restoreDeferredRegion = async ({ pixels, region, origin }: DeferredRegion, freshBinding: GeneralImageSourceBinding, signal: AbortSignal): Promise<string | null> => {
    const fresh = liveCapture(freshBinding);
    const freshPixels = capturePixels.get(freshBinding);
    if (!fresh || signal.aborted || !freshPixels || (pixels.width !== freshPixels.width || pixels.height !== freshPixels.height || pixels.rgbaBase64 !== freshPixels.rgbaBase64)
      || fresh.target.width !== region.width || fresh.target.height !== region.height
      || !await verifyCanonicalApprovedRegion(region) || signal.aborted || !liveCapture(freshBinding)) return null;
    return storeCanonicalRegion(freshBinding.documentId, region, origin);
  };
  const deferCanonicalRegion = async (binding: GeneralImageSourceBinding, key: string): Promise<GeneralImageDeferredResource | null> => {
    const stored = canonicalRegionStore.get(key);
    const pixels = capturePixels.get(binding);
    if (!pixels || stored?.documentId !== binding.documentId || !liveCapture(binding) || !await verifyCanonicalApprovedRegion(stored.region)
      || !liveCapture(binding)) return null;
    // The host retains the approved document-resolution bytes and their origin across a tab or transient reopen.
    const deferred = Object.freeze({ pixels, region: stored.region, origin: stored.origin });
    return async (freshBinding, signal) => deferredRestorers.get(freshBinding)?.region(deferred, freshBinding, signal) ?? null;
  };
  const sourceKeyFor = (state: ReturnType<typeof useEditorStore.getState>, compositor: Compositor, generation: number): string | null => {
    const document = state.document;
    if (!document || !state.resourceBridge) return null;
    if (currentSource && sourceIsCurrent(currentSource, state, compositor, generation)) return currentSource.sourceKey;
    const resources = resourceWitnessFor(document, compositor);
    if (!resources) return null;
    const issued = Object.freeze({
      document: new WeakRef(document),
      replacementEpoch: state.documentReplacementEpoch,
      history: new WeakRef(state.history),
      bridge: state.resourceBridge,
      compositor,
      generation,
      resources: new WeakRef(resources),
      sourceKey: `general-image-source-${nextSourceKey++}`,
    });
    currentSource = issued;
    return issued.sourceKey;
  };
  const layersForPlan = (
    plan: GeneralImageCompositionPlan,
    source: GeneralImageAsset,
    region: GeneralImageRegionResource,
    protectionMask: GeneralImageAsset | null,
  ): readonly CompositionLayer[] | null => {
    const coverage = maskCoverage(region, source, protectionMask);
    const sourcePixels = decodeGeneralImagePixels(source);
    if (!coverage || !sourcePixels) return null;
    if ((plan.kind === 'source-cutout' || plan.kind === 'masked-adjustment') && !hasEffectiveSupport(coverage)) return null;
    const cutout = (name: string, transform?: Readonly<{ x: number; y: number; scale: number; rotation: number }>): CompositionLayer => {
      const layer = createRasterLayer({
        name: sanitizeFileName(name.trim() || 'Object cutout'), width: source.width, height: source.height,
        hasMask: true, ...(transform ? {
          offset: { x: transform.x, y: transform.y },
          rotation: transform.rotation,
          sourceSize: { w: source.width, h: source.height },
        } : {}),
      });
      const transformed = transform
        ? { ...layer, size: { w: Math.max(1, Math.round(source.width * transform.scale)), h: Math.max(1, Math.round(source.height * transform.scale)) } }
        : layer;
      return Object.freeze({ layer: transformed, pixels: sourcePixels.slice(), mask: coverage });
    };
    if (plan.kind === 'source-cutout') return Object.freeze([cutout(plan.name)]);
    if (plan.kind === 'layer-transform') {
      // The document draft hides source roots before publishing this layer, so
      // this is isolated-object framing on transparency, never a claimed
      // in-scene relocation with a fabricated clean plate.
      const unconstrained = maskCoverage(region, source, protectionMask, false);
      if (!unconstrained) return null;
      const layer = cutout(plan.name, plan);
      return Object.freeze([Object.freeze({ ...layer, mask: unconstrained })]);
    }
    if (plan.kind === 'masked-adjustment') {
      const node = createAdjustmentNode(plan.adjustment);
      if (!adjustmentValuesAreNative(plan)) return null;
      const values: Record<string, AdjustmentParamValue> = plan.adjustment === 'color-balance'
        ? { cyanRed: [...plan.values.cyanRed], magentaGreen: [...plan.values.magentaGreen], yellowBlue: [...plan.values.yellowBlue], preserveLuminosity: true }
        : plan.adjustment === 'hue-saturation'
          ? { hue: [...plan.values.hue], saturation: [...plan.values.saturation], lightness: [...plan.values.lightness], overlap: plan.values.overlap }
          : plan.adjustment === 'brightness-contrast'
            ? { brightness: plan.values.brightness, contrast: plan.values.contrast }
            : { stdDevX: plan.values.stdDevX, stdDevY: plan.values.stdDevY };
      const layer = createAdjustmentLayer({
        name: sanitizeFileName(plan.name.trim() || 'Masked adjustment'), width: source.width, height: source.height,
        adjustmentSelection: 'ignore',
        effects: [{ ...node, params: { ...node.params, ...values } }],
      });
      return Object.freeze([Object.freeze({ layer: { ...layer, hasMask: true }, pixels: null, mask: coverage })]);
    }
    const foreground = maskCoverage(region, source, protectionMask, false);
    if (!foreground) return null;
    const baseText = createTextContent(source.width, source.height);
    const textLayer = createRasterLayer({ name: sanitizeFileName(plan.name.trim() || 'Text'), width: source.width, height: source.height });
    textLayer.text = {
      ...baseText,
      content: plan.text,
      color: plan.color,
      fontSize: Math.round(plan.fontSize),
      x: Math.max(0, Math.min(source.width - 1, Math.round(plan.x))),
      y: Math.max(0, Math.min(source.height - 1, Math.round(plan.y))),
    };
    return Object.freeze([
      Object.freeze({ layer: textLayer, pixels: renderTextToPixels(textLayer.text, source.width, source.height), mask: null }),
      Object.freeze({ ...cutout(`${plan.name} subject`), mask: foreground }),
    ]);
  };
  const installCompositionResources = (bridge: LayerResourceBridge, layers: readonly CompositionLayer[]): boolean => {
    const installed: string[] = [];
    const coverage = new Map<NativeAdjustmentMaskResource, Float32Array>();
    const uses = new Map<NativeAdjustmentMaskResource, number>();
    for (const item of layers) if (item.maskResource) uses.set(item.maskResource, (uses.get(item.maskResource) ?? 0) + 1);
    try {
      for (const item of layers) {
        if (item.pixels && bridge.installLayerPixelsChecked?.(item.layer, item.layer.sourceSize.w, item.layer.sourceSize.h, item.pixels) !== true) throw new Error('layer-install-failed');
        // Register before mask creation so a partial mask allocation is also released.
        installed.push(item.layer.id);
        if (item.layer.hasMask) {
          let mask = item.mask;
          if (!mask && item.maskResource) {
            mask = coverage.get(item.maskResource) ?? item.maskResource.readCoverage();
            if (mask) coverage.set(item.maskResource, mask);
          }
          if (!mask) throw new Error('layer-mask-missing');
          bridge.createMask(item.layer, 1);
          bridge.uploadMask(item.layer.id, item.layer.sourceSize.w, item.layer.sourceSize.h, mask);
          if (item.maskResource) {
            const remaining = (uses.get(item.maskResource) ?? 1) - 1;
            uses.set(item.maskResource, remaining);
            if (remaining === 0) { mask.fill(0); coverage.delete(item.maskResource); }
          }
        }
      }
      return true;
    } catch {
      for (const id of installed.reverse()) {
        try { bridge.disposeLayer(id); } catch { /* The original refusal remains authoritative. */ }
      }
      return false;
    } finally { for (const mask of coverage.values()) mask.fill(0); }
  };
  const compositionInstallerFor = (bridge: LayerResourceBridge) =>
    (layers: readonly CompositionLayer[]) => installCompositionResources(bridge, layers);
  const releaseCompositionResources = (bridge: LayerResourceBridge, layers: readonly CompositionLayer[]): void => {
    for (const item of [...layers].reverse()) {
      try { bridge.disposeLayer(item.layer.id); } catch { /* Release cannot repair a lost canvas host. */ }
    }
  };
  const releaseStagedInsideGate = (stagedId: string): boolean => {
    const staged = stagedCompositions.get(stagedId);
    if (!staged) return true;
    if (staged.prepared) {
      if (!staged.prepared.releasePreview()) return false;
      try { staged.prepared.retire(); } catch { return false; }
      forgetStagedComposition(stagedId); return true;
    }
    const pending = pendingReleases.get(stagedId) ?? new Set(staged.layers.map(item => item.layer.id));
    pendingReleases.set(stagedId, pending);
    for (const item of [...staged.layers].reverse()) {
      if (!pending.has(item.layer.id)) continue;
      try { staged.bridge.disposeLayer(item.layer.id); pending.delete(item.layer.id); } catch { /* Retain failed resources for a later release attempt. */ }
    }
    if (pending.size) return false;
    forgetStagedComposition(stagedId); return true;
  };
  const releaseStagedComposition = async (stagedId: string): Promise<void> => {
    await automationExecutionGate.runExclusive(async () => {
      retryNativeOrphans();
      if (!releaseStagedInsideGate(stagedId)) throw new Error('Native composition resources could not be released.');
    });
  };
  const publishedAreaContinuity = new Map<string, Readonly<{
    plan: AreaEditCropPlan;
    cropFeatherMask: Float32Array;
    canonicalRegion: CanonicalApprovedRegion;
    canonicalRegionKey: string;
    origin: GeneralImageAreaOrigin;
    selectionName: string;
  }>>();
  const rememberPublishedAreaContinuity = (
    key: string,
    entry: Readonly<{ plan: AreaEditCropPlan; cropFeatherMask: Float32Array; canonicalRegion: CanonicalApprovedRegion; canonicalRegionKey: string; origin: GeneralImageAreaOrigin; selectionName: string }>,
  ) => {
    if (isWholePhotoCanonicalRegion(entry.canonicalRegion)) return;
    publishedAreaContinuity.set(key, entry);
    while (publishedAreaContinuity.size > 4) {
      const oldest = publishedAreaContinuity.keys().next().value;
      if (oldest === undefined) break;
      publishedAreaContinuity.delete(oldest);
    }
  };
  const publishedScaledContinuity = new Map<string, Readonly<{
    plan: WholePhotoScalePlan;
    canonicalRegion: CanonicalApprovedRegion | null;
    canonicalRegionKey: string | null;
    canonicalRegionOrigin: GeneralImageAreaOrigin | null;
  }>>();
  const rememberPublishedScaledContinuity = (
    key: string,
    entry: Readonly<{ plan: WholePhotoScalePlan; canonicalRegion: CanonicalApprovedRegion | null; canonicalRegionKey: string | null; canonicalRegionOrigin: GeneralImageAreaOrigin | null }>,
  ) => {
    const stripRegion = entry.canonicalRegion !== null && isWholePhotoCanonicalRegion(entry.canonicalRegion);
    publishedScaledContinuity.set(key, stripRegion
      ? Object.freeze({ plan: entry.plan, canonicalRegion: null, canonicalRegionKey: null, canonicalRegionOrigin: null })
      : entry);
    while (publishedScaledContinuity.size > 4) {
      const oldest = publishedScaledContinuity.keys().next().value;
      if (oldest === undefined) break;
      publishedScaledContinuity.delete(oldest);
    }
  };
  const publishedCanonicalContinuity = new Map<string, Readonly<{
    canonicalRegion: CanonicalApprovedRegion;
    canonicalRegionKey: string;
    origin: GeneralImageAreaOrigin;
  }>>();
  const rememberPublishedCanonicalContinuity = (
    key: string,
    entry: Readonly<{ canonicalRegion: CanonicalApprovedRegion; canonicalRegionKey: string; origin: GeneralImageAreaOrigin }>,
  ) => {
    if (isWholePhotoCanonicalRegion(entry.canonicalRegion)) return;
    publishedCanonicalContinuity.set(key, entry);
    while (publishedCanonicalContinuity.size > 4) {
      const oldest = publishedCanonicalContinuity.keys().next().value;
      if (oldest === undefined) break;
      publishedCanonicalContinuity.delete(oldest);
    }
  };
  const restoreDeferredComposition = (deferred: DeferredComposition, binding: GeneralImageSourceBinding, resumeSignal: AbortSignal): Promise<string | null> =>
    automationExecutionGate.runExclusive(async () => {
    const { source, pixels, layers, plan, publicationForm, areaEdit, wholePhotoScope, allocationBytes, native, restoreRegion } = deferred;
    const live = liveCapture(binding);
    if (!live || resumeSignal.aborted) return null;
    const { target, bridge, compositor, capture, history } = live;
    const isCurrent = () => !resumeSignal.aborted && liveCapture(binding)?.target === target;
    const canonicalRegionKey = restoreRegion ? await restoreRegion(binding, resumeSignal) : null;
    if (!isCurrent() || (areaEdit && !canonicalRegionKey)) return null;
    retryNativeOrphans();
    if (stagedCompositions.size + nativeOrphans.size >= MAX_STAGED_COMPOSITIONS
      || allocationBytes > MAX_STAGED_COMPOSITION_BYTES - stagedCompositionBytes
      || layers.some(item => target.layers.some(layer => layer.id === item.layer.id) || !compositor.layerResourceAbsent(item.layer.id))) return null;
    const raw = readPixelOnlyDocumentOutput('general-image-capture', target, document => compositor.readCompositePixelsSrgb(document));
    const original = decodeGeneralImagePixels(source);
    if (!original || raw.width !== source.width || raw.height !== source.height || !sameBytes(raw.data, original)) return null;
    const hideOriginalRoots = publicationForm === 'replacement' || plan?.kind === 'layer-transform';
    const draft = stagedCompositionDocument(target, layers, hideOriginalRoots);
    const admission = admitPredictedDocumentByteGrowth({
      beforeDocument: target, predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
      historyBytes: history.estimatedMemoryBytes, additionalCommandHistoryBytes: compositionLayerBytes(layers),
      history, afterKeepsLiveSelection: target.selection !== null && draft.selection?.data.buffer === target.selection.data.buffer,
    });
    if (!admission.admitted) return null;
    const prepared = native ? prepareGeneralImageNativeAdjustmentResources(target, draft, layers, hideOriginalRoots,
      allocationBytes, { compositor, bridge, isCurrent, install: compositionInstallerFor(bridge) }) : null;
    if (native && !prepared) return null;
    const retainedId = `general-image-composition-${nextStagedComposition++}`;
    const witnesses: NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[] = [];
    stagedCompositions.set(retainedId, Object.freeze({
      binding, capture, compositor, bridge, document: draft, plan, publicationForm, source, layers, pixels, allocationBytes,
      witnesses, areaEdit, canonicalRegionKey, wholePhotoScope,
      ...(prepared ? { prepared } : {}),
    }));
    stagedCompositionBytes += allocationBytes;
    const retainReviewedDraft = (): boolean => {
      if (!(prepared ? prepared.prepare() : installCompositionResources(bridge, layers)) || !isCurrent()) return false;
      for (const { layer } of layers) {
        const witness = compositor.captureLayerResourceWitness(layer.id, layer.sourceSize.w, layer.sourceSize.h);
        if (!witness) return false;
        witnesses.push(witness);
      }
      const preview = readPixelOnlyDocumentOutput('general-image-capture', prepared?.renderDocument ?? draft,
        document => compositor.readCompositePixelsSrgb(document));
      const reviewed = decodeGeneralImagePixels(pixels);
      return reviewed !== null && preview.width === pixels.width && preview.height === pixels.height
        && sameBytes(preview.data, reviewed) && isCurrent();
    };
    let retained = false;
    let released = true;
    try {
      retained = retainReviewedDraft();
    } finally {
      if (!retained) released = releaseStagedInsideGate(retainedId);
    }
    if (!released) throw new Error('Native composition resources could not be released.');
    return retained ? retainedId : null;
  }, { signal: resumeSignal });
  const restoreDeferred = Object.freeze({ region: restoreDeferredRegion, composition: restoreDeferredComposition });
  return Object.freeze({
    readOperationCrop: async (binding: GeneralImageSourceBinding, crop: AreaEditRect, signal: AbortSignal) => {
      const source = liveCapture(binding);
      if (!source || !generalImageSignalIsLive(signal)) return null;
      const area = areaCaptures.get(binding);
      // The working raster for an area capture is relative to its crop, just as its Keep replay is.
      const size = area?.plan.cropRect ?? source.target;
      if (![crop.x, crop.y, crop.width, crop.height].every(Number.isSafeInteger)
        || crop.x < 0 || crop.y < 0 || crop.width < 1 || crop.height < 1
        || crop.width > GENERAL_IMAGE_REMOVAL_MAX_CROP || crop.height > GENERAL_IMAGE_REMOVAL_MAX_CROP
        || crop.x + crop.width > size.width || crop.y + crop.height > size.height) return null;
      if (area) return sliceRgbaRect(area.cropOriginalRgba, size.width, crop);
      try {
        const pixels = await createDocumentRectReaderAsync(source.compositor, source.target, signal)(crop);
        return generalImageSignalIsLive(signal) && liveCapture(binding) ? pixels : null;
      } catch {
        return null;
      }
    },
    readAreaWriteScope: async (binding: GeneralImageSourceBinding, signal: AbortSignal) => {
      const area = areaCaptures.get(binding);
      if (!area || !generalImageSignalIsLive(signal) || !liveCapture(binding)) return null;
      const { canonicalRegion, plan: { cropRect } } = area;
      return {
        alpha: projectWriteScope(canonicalRegion.alpha8, canonicalRegion, canonicalRegion, cropRect),
        size: { width: cropRect.width, height: cropRect.height },
        nativeRect: cropRect,
      };
    },
    // ── 4. Source Capture ─────────────────────────────────────────────────────
    capture: async (signal: AbortSignal, options?: GeneralImageCaptureOptions) => {
      if (!generalImageSignalIsLive(signal)) return null;
      const source = useEditorStore.getState().document;
      if (!source) return null;
      if (fullResolutionBlockReason(source.id) !== null) {
        try { await awaitPendingFullResolutionUpgrade(source.id); } catch { return null; }
        if (!generalImageSignalIsLive(signal)) return null;
      }
      const before = useEditorStore.getState();
      const selectionMode = options?.selection ?? 'ignore';
      const explicitMask = options?.areaMask ?? null;
      const selection = selectionMode === 'ignore' || explicitMask !== null ? null : source?.selection ?? null;
      const compositor = environment.compositor();
      const generation = environment.generation();
      if (before.document !== source || !compositor || !before.resourceBridge) return null;
      if (explicitMask !== null && explicitMask.length !== source.width * source.height) return null;
      if (selection && (selection.width !== source.width || selection.height !== source.height || selection.data.length !== source.width * source.height)) return null;

      const sourceKey = sourceKeyFor(before, compositor, generation);
      if (!sourceKey || currentSource === null) return null;
      const captureRecord = currentSource;
      const reusable = selectionMode === 'ignore' && explicitMask === null && options?.areaEdit === false;
      const preparationKey = JSON.stringify([sourceKey, options?.providerTarget ?? null]);
      if (reusable && preparedWholePhoto?.key === preparationKey) return preparedWholePhoto.capture;
      const rememberCapture = (capture: GeneralImageCapture): GeneralImageCapture => {
        capturePixels.set(capture.binding, capture.asset);
        rememberGeneralImageInspectionCapture(capture);
        if (!capture.areaEdit && !capture.selectionMask && !capture.scaledPhoto?.downscaled) fullPhotoPixels.set(capture.binding, capture.asset);
        if (reusable) preparedWholePhoto = { key: preparationKey, capture };
        return capture;
      };

      const rawInheritedArea = options?.areaEdit === undefined && !options?.areaMask
        && (options?.selection === undefined || options.selection === 'ignore')
        ? publishedAreaContinuity.get(sourceKey) ?? null
        : null;
      const inheritedArea = rawInheritedArea && !isWholePhotoCanonicalRegion(rawInheritedArea.canonicalRegion)
        ? rawInheritedArea
        : null;
      const wantsAreaCrop = inheritedArea !== null
        || explicitMask !== null
        || (selection !== null && options?.areaEdit !== false && (
          options?.areaEdit === true
          || Math.min(source.width, source.height) >= 16
          || !generalImageDimensionsAreAdmissible(source.width, source.height)
        ));

      if (wantsAreaCrop) {
        if (!sourceDimensionsAreValidForAreaCrop(source.width, source.height)) return null;
        let plan: AreaEditCropPlan | null = null;
        let cropFeatherMask: Float32Array | null = null;
        let canonicalRegion: CanonicalApprovedRegion | null = null;
        let canonicalRegionKey: string | null = null;
        let canonicalRegionOrigin: GeneralImageAreaOrigin = 'engine';
        let selectionName = selectionMode === 'protected' ? 'Protected selection complement' : 'Marked area';

        if (inheritedArea !== null) {
          if (inheritedArea.plan.documentWidth !== source.width || inheritedArea.plan.documentHeight !== source.height) return null;
          plan = inheritedArea.plan;
          cropFeatherMask = inheritedArea.cropFeatherMask;
          canonicalRegion = inheritedArea.canonicalRegion;
          canonicalRegionKey = inheritedArea.canonicalRegionKey;
          canonicalRegionOrigin = resolveGeneralImageAreaOrigin(inheritedArea.origin);
          selectionName = inheritedArea.selectionName;
        } else {
          const totalPixels = source.width * source.height;
          const rawEditable = new Float32Array(totalPixels);
          const inputWeights = explicitMask ?? selection!.data;
          for (let index = 0; index < totalPixels; index += 1) {
            const rawWeight = Math.min(1, Math.max(0, inputWeights[index] ?? 0));
            rawEditable[index] = selectionMode === 'protected' ? 1 - rawWeight : rawWeight;
          }
          // Store the canonical approved region ONCE at document source resolution before any feathering.
          canonicalRegion = await createCanonicalApprovedRegion(rawEditable, source.width, source.height);
          // Protecting a small spot leaves 90%+ of the photo editable; that complement is not a person-drawn whole-photo
          // mask and still requires the explicit whole-photo click.
          canonicalRegionOrigin = selectionMode === 'protected' && explicitMask === null && isWholePhotoCanonicalRegion(canonicalRegion)
            ? 'engine'
            : 'person';
          const alreadyFeathered = explicitMask !== null || (selection?.feather ?? 0) > 0;
          if (alreadyFeathered) {
            const normalized = ensureFeatheredAreaMask(rawEditable, source.width, source.height, { alreadyFeathered: true });
            plan = planAreaEditCrop(normalized, source.width, source.height, options?.providerTarget);
            if (plan !== null) {
              cropFeatherMask = sliceAreaMaskRect(normalized, source.width, plan.cropRect);
            }
          } else {
            // Sharp binary selection: feather strictly INWARD inside the canonical region so zero outside pixels ever open.
            plan = planAreaEditCrop(rawEditable, source.width, source.height, options?.providerTarget);
            if (plan !== null) {
              const cropAlpha8 = new Uint8Array(plan.cropRect.width * plan.cropRect.height);
              for (let row = 0; row < plan.cropRect.height; row += 1) {
                const srcStart = (plan.cropRect.y + row) * source.width + plan.cropRect.x;
                cropAlpha8.set(
                  canonicalRegion.alpha8.subarray(srcStart, srcStart + plan.cropRect.width),
                  row * plan.cropRect.width,
                );
              }
              cropFeatherMask = inwardFeatherWeights(cropAlpha8, plan.cropRect.width, plan.cropRect.height, PIXEL_LOCK_INWARD_FEATHER_PX);
            }
          }
        }

        if (plan !== null && cropFeatherMask !== null && canonicalRegion !== null) {
          if (!generalImageDimensionsAreAdmissible(plan.requestWidth, plan.requestHeight)) return null;
          let cropRaw: { width: number; height: number; data: Uint8Array };
          try {
            cropRaw = readPixelOnlyDocumentOutput('general-image-capture', source, (target) => {
              const regionReader = (compositor as Compositor & {
                readCompositeRegionPixelsSrgb?: (doc: Document, rect: { x: number; y: number; w: number; h: number }) => { width: number; height: number; data: Uint8Array } | null;
              }).readCompositeRegionPixelsSrgb;
              if (typeof regionReader === 'function') {
                const region = regionReader.call(compositor, target, {
                  x: plan.cropRect.x,
                  y: plan.cropRect.y,
                  w: plan.cropRect.width,
                  h: plan.cropRect.height,
                });
                if (region) return region;
              }
              const full = compositor.readCompositePixelsSrgb(target);
              if (full.width !== target.width || full.height !== target.height) {
                throw new Error('Composite dimensions did not match document.');
              }
              return {
                width: plan.cropRect.width,
                height: plan.cropRect.height,
                data: sliceRgbaRect(full.data, target.width, plan.cropRect),
              };
            });
            checkedRgba8BufferByteLength(cropRaw.width, cropRaw.height, 'General image area source');
          } catch { return null; }

          const binding = Object.freeze({ documentId: source.id, revision: source.revision, generation });
          const capture = currentSource;
          if (cropRaw.width !== plan.cropRect.width || cropRaw.height !== plan.cropRect.height
            || cropRaw.data.byteLength !== plan.cropRect.width * plan.cropRect.height * 4
            || !generalImageSignalIsLive(signal)
            || environment.compositor() !== compositor
            || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
            || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
            || (selection !== null && useEditorStore.getState().document?.selection !== selection)) return null;

          const cropOriginalRgba = cropRaw.data.slice();
          const requestSourceRgba = downsampleAreaSourceRgba(
            cropOriginalRgba,
            plan.cropRect.width,
            plan.cropRect.height,
            plan.requestWidth,
            plan.requestHeight,
          );
          // Working-size mask derived from the canonical region / feather for provider sends only.
          const requestMaskRgba = encodeAreaRequestMaskRgba(
            cropFeatherMask,
            plan.cropRect.width,
            plan.cropRect.height,
            plan.requestWidth,
            plan.requestHeight,
          );
          const pixels = await encodeGeneralImagePixelsAsync(plan.requestWidth, plan.requestHeight, requestSourceRgba);
          const selectionMask = await encodeGeneralImagePixelsAsync(plan.requestWidth, plan.requestHeight, requestMaskRgba);
          if (!pixels || !selectionMask || !generalImageSignalIsLive(signal)
            || environment.compositor() !== compositor
            || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
            || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
            || (selection !== null && useEditorStore.getState().document?.selection !== selection)) return null;

          const frozenPlan = Object.freeze({
            ...plan,
            maskBounds: Object.freeze({ ...plan.maskBounds }),
            cropRect: Object.freeze({ ...plan.cropRect }),
          });
          const resolvedRegionKey = canonicalRegionKey ?? storeCanonicalRegion(source.id, canonicalRegion, canonicalRegionOrigin);
          captures.set(binding, capture);
          bindingCanonicalRegionKeys.set(binding, resolvedRegionKey);
          areaCaptures.set(binding, Object.freeze({
            plan: frozenPlan,
            cropOriginalRgba,
            cropFeatherMask,
            requestSourceRgba,
            canonicalRegion,
            canonicalRegionKey: resolvedRegionKey,
            selectionName,
          }));
          const asset = Object.freeze({ id: 'source', name: source.name || 'Current photo', role: 'source' as const, ...pixels });
          copyGeneralImagePreviewMemo(pixels, asset);
          capturePixels.set(binding, asset);
          const areaCapture: GeneralImageCapture = Object.freeze({
            binding,
            sourceKey,
            asset,
            selectionMask: Object.freeze({ id: 'selection', name: selectionName, role: 'mask' as const, ...selectionMask }),
            canonicalRegion,
            canonicalRegionKey: resolvedRegionKey,
            areaOrigin: canonicalRegionOrigin,
            areaEdit: frozenPlan,
          });
          rememberGeneralImageInspectionCapture(areaCapture);
          return areaCapture;
        }
        // An explicit empty/full area mask fails closed rather than widening permission.
        if (explicitMask !== null) return null;
      }

      const inheritedScaled = options?.providerTarget === undefined
        && options?.areaEdit !== true
        && (options?.selection === undefined || options.selection === 'ignore')
        ? publishedScaledContinuity.get(sourceKey) ?? null
        : null;
      const inheritedScalePlan = inheritedScaled?.plan ?? null;
      const scalePlan = inheritedScalePlan
        && inheritedScalePlan.documentWidth === source.width
        && inheritedScalePlan.documentHeight === source.height
        ? inheritedScalePlan
        : planWholePhotoScale(source.width, source.height, {
            providerTarget: options?.providerTarget,
            hasSelectionMask: selection !== null,
          });
      if (!scalePlan || !generalImageDimensionsAreAdmissible(scalePlan.requestWidth, scalePlan.requestHeight)) {
        return null;
      }

      if (scalePlan.downscaled) {
        const binding = Object.freeze({ documentId: source.id, revision: source.revision, generation });
        const longestEdge = Math.max(source.width, source.height);
        const previewScale = longestEdge > MAX_SCALED_PREVIEW_EDGE ? MAX_SCALED_PREVIEW_EDGE / longestEdge : 1;
        const previewWidth = Math.max(1, Math.round(source.width * previewScale));
        const previewHeight = Math.max(1, Math.round(source.height * previewScale));
        // When the working copy already meets or exceeds preview resolution, derive previewBaseRgba off-thread on demand
        // instead of spawning a second full-photo downsampler and copying every full-width strip on the main thread.
        const needsFullResPreviewCapture = previewWidth > scalePlan.requestWidth || previewHeight > scalePlan.requestHeight;
        const targets = needsFullResPreviewCapture
          ? [
              { width: scalePlan.requestWidth, height: scalePlan.requestHeight },
              { width: previewWidth, height: previewHeight },
            ]
          : [{ width: scalePlan.requestWidth, height: scalePlan.requestHeight }];

        const readRect = createDocumentRectReaderAsync(compositor, source, signal);
        let downsampled: readonly Uint8Array[] | null = null;
        try {
          downsampled = await downsampleWholePhotoStripsAsync({
            transferStripBuffers: true,
            stripRows: 256,
            srcWidth: source.width,
            srcHeight: source.height,
            targets,
            signal,
            readStrip: (stripY, stripHeight) => {
              const live = useEditorStore.getState();
              if (
                !generalImageSignalIsLive(signal)
                || environment.compositor() !== compositor
                || !sourceIsCurrent(captureRecord, live, compositor, environment.generation())
                || !generalImageBindingMatches(binding, live.document, environment.generation())
                || (selection !== null && live.document?.selection !== selection)
              ) {
                throw new Error('Source changed during scaled capture.');
              }
              return readRect({ x: 0, y: stripY, width: source.width, height: stripHeight });
            },
          });
        } catch {
          return null;
        }
        if (!downsampled || downsampled.length !== targets.length) return null;

        const requestSourceRgba = downsampled[0]!;
        const previewBaseRgba = needsFullResPreviewCapture
          ? downsampled[1]!
          : (previewWidth === scalePlan.requestWidth && previewHeight === scalePlan.requestHeight ? requestSourceRgba : null);
        const pixels = await encodeGeneralImagePixelsAsync(scalePlan.requestWidth, scalePlan.requestHeight, requestSourceRgba);
        if (
          !pixels
          || !generalImageSignalIsLive(signal)
          || environment.compositor() !== compositor
          || !sourceIsCurrent(captureRecord, useEditorStore.getState(), compositor, environment.generation())
          || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
          || (selection !== null && useEditorStore.getState().document?.selection !== selection)
        ) {
          return null;
        }

        let selectionMask: ReturnType<typeof encodeGeneralImagePixels> = null;
        let canonicalRegion: CanonicalApprovedRegion | null = null;
        let canonicalRegionKey: string | null = null;
        let canonicalRegionOrigin: GeneralImageAreaOrigin | null = null;
        if (selection) {
          const fullResSelectionAlpha8 = new Uint8Array(selection.data.length);
          for (let index = 0; index < selection.data.length; index += 1) {
            const coverage = Math.min(1, Math.max(0, selection.data[index] ?? 0));
            const weight = selectionMode === 'protected' ? 1 - coverage : coverage;
            if (weight > 0) fullResSelectionAlpha8[index] = 255;
          }
          // Store the canonical approved region ONCE at full document resolution with its digest.
          canonicalRegion = await createCanonicalApprovedRegion(fullResSelectionAlpha8, source.width, source.height);
          canonicalRegionOrigin = selectionMode === 'protected' && isWholePhotoCanonicalRegion(canonicalRegion) ? 'engine' : 'person';
          canonicalRegionKey = storeCanonicalRegion(source.id, canonicalRegion, canonicalRegionOrigin);
          // Working-size mask is derived from the canonical region for provider sends only.
          const maskRgba = deriveWorkingMaskFromCanonicalRegion(
            canonicalRegion,
            scalePlan.requestWidth,
            scalePlan.requestHeight,
          );
          selectionMask = await encodeGeneralImagePixelsAsync(scalePlan.requestWidth, scalePlan.requestHeight, maskRgba);
          if (!selectionMask) return null;
        } else if (
          inheritedScaled?.canonicalRegion
          && inheritedScaled.canonicalRegionKey
          && !isWholePhotoCanonicalRegion(inheritedScaled.canonicalRegion)
          && inheritedScaled.canonicalRegion.width === source.width
          && inheritedScaled.canonicalRegion.height === source.height
        ) {
          canonicalRegion = inheritedScaled.canonicalRegion;
          canonicalRegionKey = inheritedScaled.canonicalRegionKey;
          canonicalRegionOrigin = resolveGeneralImageAreaOrigin(inheritedScaled.canonicalRegionOrigin);
          const maskRgba = deriveWorkingMaskFromCanonicalRegion(
            canonicalRegion,
            scalePlan.requestWidth,
            scalePlan.requestHeight,
          );
          selectionMask = await encodeGeneralImagePixelsAsync(scalePlan.requestWidth, scalePlan.requestHeight, maskRgba);
          if (!selectionMask) return null;
        }

        captures.set(binding, captureRecord);
        if (canonicalRegionKey !== null) bindingCanonicalRegionKeys.set(binding, canonicalRegionKey);
        scaledCaptures.set(binding, {
          isCurrent: () => environment.compositor() === compositor
            && sourceIsCurrent(captureRecord, useEditorStore.getState(), compositor, environment.generation())
            && generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation()),
          plan: scalePlan,
          readOriginal: async rect => {
            const current = () => environment.compositor() === compositor
              && sourceIsCurrent(captureRecord, useEditorStore.getState(), compositor, environment.generation())
              && generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation());
            if (!current()) return null;
            const bytes = await createDocumentRectReaderAsync(compositor, source, new AbortController().signal)(rect);
            return current() ? bytes : null;
          },
          requestSourceRgba,
          canonicalRegion,
          canonicalRegionKey,
          previewBaseRgba,
          previewWidth,
          previewHeight,
        });
        rememberPublishedScaledContinuity(sourceKey, {
          plan: scalePlan,
          canonicalRegion,
          canonicalRegionKey,
          canonicalRegionOrigin,
        });
        const asset = Object.freeze({ id: 'source', name: source.name || 'Current photo', role: 'source' as const, ...pixels });
        copyGeneralImagePreviewMemo(pixels, asset);
        return rememberCapture(Object.freeze({
          binding,
          sourceKey,
          asset,
          ...(selectionMask ? { selectionMask: Object.freeze({ id: 'selection', name: selectionMode === 'protected' ? 'Protected selection complement' : 'Current selection', role: 'mask' as const, ...selectionMask }) } : {}),
          ...(canonicalRegion ? { canonicalRegion } : {}),
          ...(canonicalRegionKey ? { canonicalRegionKey, areaOrigin: resolveGeneralImageAreaOrigin(canonicalRegionOrigin) } : {}),
          scaledPhoto: scalePlan,
        }));
      }

      if (!generalImageDimensionsAreAdmissible(source.width, source.height)) return null;
      let raw;
      try {
        raw = readPixelOnlyDocumentOutput('general-image-capture', source, (target) => compositor.readCompositePixelsSrgb(target));
        checkedRgba8BufferByteLength(raw.width, raw.height, 'General image source');
      } catch { return null; }
      const binding = Object.freeze({ documentId: source.id, revision: source.revision, generation });
      captures.set(binding, captureRecord);
      const capture = captureRecord;
      if (raw.width !== source.width || raw.height !== source.height || !generalImageSignalIsLive(signal)
        || environment.compositor() !== compositor
        || !capture || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
        || (selection !== null && useEditorStore.getState().document?.selection !== selection)) return null;
      const pixels = await encodeGeneralImagePixelsAsync(raw.width, raw.height, raw.data);
      if (!pixels || !generalImageSignalIsLive(signal) || environment.compositor() !== compositor
        || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
        || (selection !== null && useEditorStore.getState().document?.selection !== selection)) return null;
      let selectionMask: ReturnType<typeof encodeGeneralImagePixels> = null;
      let canonicalRegion: CanonicalApprovedRegion | null = null;
      let canonicalRegionKey: string | null = null;
      let canonicalRegionOrigin: GeneralImageAreaOrigin | null = null;
      const rawInheritedCanonical = options?.areaEdit !== true
        && (options?.selection === undefined || options.selection === 'ignore')
        ? publishedCanonicalContinuity.get(sourceKey) ?? null
        : null;
      const inheritedCanonical = rawInheritedCanonical && !isWholePhotoCanonicalRegion(rawInheritedCanonical.canonicalRegion)
        ? rawInheritedCanonical
        : null;
      if (selection) {
        const mask = new Uint8Array(source.width * source.height * 4);
        for (let index = 0; index < selection.data.length; index += 1) {
          const coverage = Math.min(1, Math.max(0, selection.data[index] ?? 0));
          const alpha = Math.round((selectionMode === 'protected' ? 1 - coverage : coverage) * 255);
          const offset = index * 4;
          mask[offset] = 255; mask[offset + 1] = 255; mask[offset + 2] = 255; mask[offset + 3] = alpha;
        }
        canonicalRegion = await createCanonicalApprovedRegion(mask, source.width, source.height);
        canonicalRegionOrigin = selectionMode === 'protected' && isWholePhotoCanonicalRegion(canonicalRegion) ? 'engine' : 'person';
        canonicalRegionKey = storeCanonicalRegion(source.id, canonicalRegion, canonicalRegionOrigin);
        bindingCanonicalRegionKeys.set(binding, canonicalRegionKey);
        selectionMask = encodeGeneralImagePixels(source.width, source.height, mask);
        if (!selectionMask) return null;
      } else if (
        inheritedCanonical
        && inheritedCanonical.canonicalRegion.width === source.width
        && inheritedCanonical.canonicalRegion.height === source.height
      ) {
        canonicalRegion = inheritedCanonical.canonicalRegion;
        canonicalRegionKey = inheritedCanonical.canonicalRegionKey;
        canonicalRegionOrigin = resolveGeneralImageAreaOrigin(inheritedCanonical.origin);
        bindingCanonicalRegionKeys.set(binding, canonicalRegionKey);
        const maskRgba = deriveWorkingMaskFromCanonicalRegion(canonicalRegion, source.width, source.height);
        selectionMask = encodeGeneralImagePixels(source.width, source.height, maskRgba);
        if (!selectionMask) return null;
      }
      const asset = Object.freeze({ id: 'source', name: source.name || 'Current photo', role: 'source' as const, ...pixels });
      copyGeneralImagePreviewMemo(pixels, asset);
      return rememberCapture(Object.freeze({
        binding,
        sourceKey,
        asset,
        ...(selectionMask ? { selectionMask: Object.freeze({ id: 'selection', name: selectionMode === 'protected' ? 'Protected selection complement' : 'Current selection', role: 'mask' as const, ...selectionMask }) } : {}),
        ...(canonicalRegion ? { canonicalRegion } : {}),
        ...(canonicalRegionKey ? { canonicalRegionKey, areaOrigin: resolveGeneralImageAreaOrigin(canonicalRegionOrigin) } : {}),
      }));
    },
    registerCanonicalRegion: async ({ binding, region, baseRegionKey, origin, workingCoordinates, isCurrent }: Parameters<NonNullable<GeneralImageCanvasPort['registerCanonicalRegion']>>[0]): Promise<string | null> => {
      const state = useEditorStore.getState();
      const target = state.document;
      const capture = captures.get(binding);
      const compositor = environment.compositor();
      if (
        isCurrent?.() === false
        || !target
        || !capture
        || !compositor
        || !sourceIsCurrent(capture, state, compositor, environment.generation())
        || !generalImageBindingMatches(binding, target, environment.generation())
      ) {
        return null;
      }
      let effectiveRegion = region;
      const area = workingCoordinates ? areaCaptures.get(binding) : undefined;
      const plan = area?.plan ?? (workingCoordinates ? scaledCaptures.get(binding)?.plan : undefined);
      if (region.width !== (plan?.requestWidth ?? target.width)
        || region.height !== (plan?.requestHeight ?? target.height)
        || !(await verifyCanonicalApprovedRegion(region)) || isCurrent?.() === false) return null;
      if (plan && (area || region.width !== target.width || region.height !== target.height)) {
        const bounds = area?.plan.cropRect ?? { x: 0, y: 0, width: target.width, height: target.height };
        const projected = resamplePermissionMaskAlpha8(region.alpha8, region.width, region.height, bounds.width, bounds.height);
        let alpha = projected;
        if (bounds.width !== target.width || bounds.height !== target.height) {
          alpha = new Uint8Array(target.width * target.height);
          for (let row = 0; row < bounds.height; row += 1) {
            const offset = row * bounds.width;
            alpha.set(projected.subarray(offset, offset + bounds.width), (bounds.y + row) * target.width + bounds.x);
          }
        }
        effectiveRegion = await createCanonicalApprovedRegion(alpha, target.width, target.height);
        if (isCurrent?.() === false) return null;
      }
      const effectiveBaseKey = baseRegionKey ?? bindingCanonicalRegionKeys.get(binding) ?? null;
      // Default is always 'engine'; registering on top of an engine area stays 'engine' even if caller claims 'person'.
      let resolvedOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(origin);
      if (effectiveBaseKey !== null) {
        const baseStored = canonicalRegionStore.get(effectiveBaseKey) ?? null;
        if (
          !baseStored
          || baseStored.documentId !== target.id
          || baseStored.region.width !== target.width
          || baseStored.region.height !== target.height
          || !(await verifyCanonicalApprovedRegion(baseStored.region))
        ) {
          return null;
        }
        if (isCurrent?.() === false) return null;
        effectiveRegion = await intersectCanonicalApprovedRegion(baseStored.region, effectiveRegion.alpha8);
        if (baseStored.origin !== 'person') resolvedOrigin = 'engine';
      }
      if (isCurrent?.() === false || effectiveRegion.editablePixels === 0) return null;
      return storeCanonicalRegion(target.id, effectiveRegion, resolvedOrigin);
    },
    deferCanonicalRegion,
    // ── 5. Full-Resolution Candidate Publication ──────────────────────────────
    publish: async ({ binding, pixels, name, form, upscaleKeep, frameKeep, canonicalRegionKey, areaEdit, wholePhotoScope, localProgramKeep, onUndo, signal }: Parameters<GeneralImageCanvasPort['publish']>[0],
      mutation?: Parameters<GeneralImageCanvasPort['publish']>[1]): Promise<GeneralImagePublication> => {
      if (!generalImageSignalIsLive(signal) || !generalImagePixelsAreAdmissible(pixels)) {
        return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'invalid' as const });
      }
      return automationExecutionGate.runExclusive(async () => {
        // Keep lands on its own schedule: a stroke in progress finishes first, and the checks below judge the photo as it then is.
        await liveRasterGestureSettled();
        if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
        emitKeepProgress(0.02);
        const initial = useEditorStore.getState();
        const target = initial.document;
        const initialBridge = initial.resourceBridge;
        const historyBefore = initial.history;
        const capture = captures.get(binding);
        const area = areaCaptures.get(binding) ?? null;
        const scaled = scaledCaptures.get(binding) ?? null;
        const compositor = environment.compositor();
        if (!target || !initialBridge || !capture || !compositor || !sourceIsCurrent(capture, initial, compositor, environment.generation())
          || !generalImageBindingMatches(binding, target, environment.generation())) return Object.freeze({ status: 'stale' as const });

        const decoded = decodeGeneralImagePixels(pixels);
        if (!decoded) return Object.freeze({ status: 'invalid' as const });
        if (decoded.byteLength > 262_144) {
          await yieldCanvasHostSlice();
          if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
        }
        if (form === 'overlay') {
          const sparseOk = await generalImageOverlayPixelsAreSparseAsync(decoded, signal);
          if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
          if (!sparseOk) return Object.freeze({ status: 'invalid' as const });
        }

        // Keep accepts NO mask or region from its caller and NEVER rebuilds one.
        // Look up the immutable document-resolution canonical region solely by key.
        const bindingKey = bindingCanonicalRegionKeys.get(binding) ?? null;
        const explicitAreaKeep = areaEdit === true || canonicalRegionKey !== undefined;
        const requiresCanonicalRegion =
          explicitAreaKeep
          || bindingKey !== null
          || area !== null
          || (scaled?.canonicalRegionKey ?? null) !== null;
        let activeCanonicalRegion: CanonicalApprovedRegion | null = null;
        let resolvedCanonicalKey: string | null = null;
        let verifiedWholePhotoFlag: GeneralImageWholePhotoFlag | null = null;
        let verifiedLocalProgramScope: GeneralImageLocalProgramKeepScope | null = null;
        const frameSize = frameKeep?.requestedSize ?? { width: target.width, height: target.height };
        const maskedTone = frameKeep?.operationRaster?.maskedTone;
        const programSteps = frameKeep?.operationRaster?.programSteps;
        const programHasFrame = programSteps?.some(step => step.kind === 'frame') ?? false;
        const retainedAdjustments: readonly GeneralImageRetainedMaskedAdjustment[] = frameKeep?.operationRaster?.adjustments ?? [];
        if (maskedTone && (
          (!sameFrameSize(maskedTone.size, frameKeep!.transform.source) && !sameFrameSize(maskedTone.size, frameKeep!.transform.output))
          || maskedTone.mask.length !== maskedTone.size.width * maskedTone.size.height
          || isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(maskedTone.mask, maskedTone.mask.length))
          || !maskedTone.mask.some(value => value !== 0)
          || !Number.isSafeInteger(maskedTone.exposureMilliEv)
          || maskedTone.exposureMilliEv === 0
        )) {
          return Object.freeze({ status: 'invalid' as const });
        }
        if (retainedAdjustments.some(adj => (
          !hasOp(adj.node.type)
          || (adj.node.opacity !== undefined && (typeof adj.node.opacity !== 'number' || !Number.isFinite(adj.node.opacity) || adj.node.opacity < 0 || adj.node.opacity > 1))
          || (adj.mask !== null && (
            !Number.isSafeInteger(adj.maskSize.width) || !Number.isSafeInteger(adj.maskSize.height)
            || adj.maskSize.width < 1 || adj.maskSize.height < 1
            || adj.mask.length !== adj.maskSize.width * adj.maskSize.height
            || !adj.mask.some(value => value !== 0)
          ))
        ))) {
          return Object.freeze({ status: 'invalid' as const });
        }
        const hasLiveAdjustments = Boolean(maskedTone) || retainedAdjustments.length > 0;
        const hasRasterSteps = (frameKeep?.operationRaster?.steps.length ?? 0) > 0;
        const hasFrameResizeOrLocal = frameKeep !== undefined && (
          !sameFrameSize(frameSize, target)
          || frameKeep.localRaster !== undefined
          || frameKeep.subjectMask !== null
          || !isIdentityGeneralImageFrameTransform(frameKeep.transform)
        );
        const isAdjustmentsOnlyKeep = frameKeep !== undefined && hasLiveAdjustments && !hasRasterSteps && !hasFrameResizeOrLocal;
        let frameLocalProgram: VerifiedLocalProgramKeep | undefined;
        if (frameKeep !== undefined) {
          const source = capturePixels.get(binding);
          if (programSteps && !programHasFrame && !requiresCanonicalRegion && localProgramKeep
            && verifyGeneralImageLocalProgramKeepScope(wholePhotoScope, localProgramKeep)) {
            frameLocalProgram = { localProgramScope: wholePhotoScope, localProgramKeep };
          }
          if ((!programSteps && (requiresCanonicalRegion || wholePhotoScope)) || upscaleKeep || form !== 'replacement' || !source
            || (!frameLocalProgram && (localProgramKeep || wholePhotoScope && !isGeneralImageWholePhotoFlag(wholePhotoScope)))
            || !verifyGeneralImageFrameKeep(frameKeep, binding, source, pixels)
            || (frameKeep.resizeSource && (!sameFrameSize(frameKeep.resizeSource, target) || target.selection !== null))
            || (frameKeep.perspectiveFullView && target.selection !== null)
            || Math.max(frameSize.width, frameSize.height) > (compositor.caps?.maxTextureSize ?? Infinity)) return Object.freeze({ status: 'invalid' as const });
        }
        if (upscaleKeep !== undefined) {
          const fullPhoto = fullPhotoPixels.get(binding);
          if (requiresCanonicalRegion || scaled !== null || form !== 'replacement' || !fullPhoto
            || wholePhotoScope || localProgramKeep || !verifyGeneralImageUpscaleKeep(upscaleKeep, binding, fullPhoto, pixels)
            || pixels.width > compositor.caps.maxTextureSize || pixels.height > compositor.caps.maxTextureSize) {
            return Object.freeze({ status: 'invalid' as const });
          }
        } else if (requiresCanonicalRegion) {
          const lookupKey =
            canonicalRegionKey !== undefined
              ? canonicalRegionKey
              : areaEdit === true
                ? null
                : bindingKey ?? area?.canonicalRegionKey ?? scaled?.canonicalRegionKey ?? null;
          if (typeof lookupKey !== 'string' || lookupKey.length === 0) {
            return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
          }
          const stored = canonicalRegionStore.get(lookupKey) ?? null;
          if (
            !stored
            || stored.documentId !== target.id
            || stored.region.width !== target.width
            || stored.region.height !== target.height
            || !(await verifyCanonicalApprovedRegion(stored.region))
          ) {
            return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
          }
          if (bindingKey !== null && lookupKey !== bindingKey) {
            const baseStored = canonicalRegionStore.get(bindingKey) ?? null;
            if (
              !baseStored
              || baseStored.documentId !== target.id
              || baseStored.region.width !== target.width
              || baseStored.region.height !== target.height
              || !(await verifyCanonicalApprovedRegion(baseStored.region))
            ) {
              return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
            }
            for (let i = 0; i < stored.region.alpha8.length; i += 1) {
              if (stored.region.alpha8[i]! > 0 && baseStored.region.alpha8[i]! === 0) {
                return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
              }
            }
          }
          activeCanonicalRegion = stored.region;
          resolvedCanonicalKey = lookupKey;
          // Only a verified LayerProgram receipt may separate its generative scope from its pixel-lock witness.
          const generativeScope = programSteps && bindingKey === null && area === null ? frameKeep?.generativeRegionScope : undefined;
          const requiresWholePhotoGrant = generativeScope?.canonicalRegionKey === lookupKey
            ? generativeScope.requiresWholePhotoGrant
            : canonicalRegionRequiresWholePhotoGrant(stored);
          if (requiresWholePhotoGrant && !isGeneralImageWholePhotoFlag(wholePhotoScope)) {
            return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });
          }
          if (activeCanonicalRegion.editablePixels === 0) {
            return Object.freeze({
              status: 'invalid' as const,
              ...(explicitAreaKeep ? { reason: PIXEL_LOCK_COPY.keepOutsideViolation } : {}),
            });
          }
        } else if (frameKeep) {
          // The frame receipt binds the native replay to this capture.
        } else if (isGeneralImageWholePhotoFlag(wholePhotoScope)) {
          verifiedWholePhotoFlag = wholePhotoScope;
        } else if (
          !explicitAreaKeep
          && bindingKey === null
          && area === null
          && (scaled?.canonicalRegionKey ?? null) === null
          && verifyGeneralImageLocalProgramKeepScope(wholePhotoScope, localProgramKeep)
        ) {
          verifiedLocalProgramScope = wholePhotoScope;
        } else {
          return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });
        }

        let candidate: Uint8Array;
        let layerWidth: number;
        let layerHeight: number;
        let layerOffset: { x: number; y: number } = { x: 0, y: 0 };
        let publishedForm: GeneralImagePublicationForm = form;
        let pixelLockVerdict: CanonicalRegionDocumentVerdict | undefined;
        let programPublication: ReturnType<typeof import('@/lib/automation/generalImage/layerProgramKeep').renderLayerProgramPublication> | null = null;
        const programOffset = programSteps && area && !programHasFrame ? area.plan.cropRect : { x: 0, y: 0 };

        if (isAdjustmentsOnlyKeep && activeCanonicalRegion === null && !retainedAdjustments.some(adj => adj.nativeWriteLimit)) {
          candidate = new Uint8Array(0);
          publishedForm = 'overlay';
          layerWidth = target.width;
          layerHeight = target.height;
        } else if (frameKeep?.resizeSource && !frameKeep.operationRaster) {
          const { width, height } = target;
          layerWidth = frameSize.width;
          layerHeight = frameSize.height;
          try {
            const read = createDocumentRectReaderAsync(compositor, target, signal);
            const result = await downsampleWholePhotoStripsAsync({
              srcWidth: width, srcHeight: height, targets: [frameSize], signal,
              stripRows: keepSourceStripRows(width), transferStripBuffers: true,
              readStrip: (y, rows) => {
                if (!sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())) throw new Error('Resize source changed.');
                return read({ x: 0, y, width, height: rows });
              },
            });
            if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
            if (!result?.[0]) return Object.freeze({ status: 'failed' as const });
            candidate = result[0];
          } catch {
            const status = signal.aborted ? 'cancelled'
              : sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation()) ? 'failed' : 'stale';
            return Object.freeze({ status });
          }
        } else if (frameKeep !== undefined) {
          const fullWidth = target.width, fullHeight = target.height;
          try {
            const native = new Uint8Array(checkedRgba8BufferByteLength(fullWidth, fullHeight));
            const read = createDocumentRectReaderAsync(compositor, target, signal);
            // Each strip waits for its own GPU fence (a 4 ms timer floor), so 1 MiB strips cost
            // ~95 round trips on 24 MP. 8 MiB strips, as in readTextureSrgbAsync, read the same bytes.
            const rows = keepSourceStripRows(fullWidth);
            for (let y = 0; y < fullHeight; y += rows) {
              const strip = await read({ x: 0, y, width: fullWidth, height: Math.min(rows, fullHeight - y) });
              if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
              if (!sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())) return Object.freeze({ status: 'stale' as const });
              native.set(strip, y * fullWidth * 4);
            }
            const source = { width: fullWidth, height: fullHeight, data: native };
            if (programSteps) {
              const { renderNativeLayerProgramPublication } = await import('@/lib/automation/generalImage/layerProgramKeep');
              if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
              const rect = area?.plan.cropRect ?? { x: 0, y: 0, width: fullWidth, height: fullHeight };
              const programSource = area
                ? { width: rect.width, height: rect.height, data: sliceRgbaRect(native, fullWidth, rect) }
                : source;
              let permission = activeCanonicalRegion?.alpha8;
              if (permission && area) {
                const cropped = new Uint8Array(rect.width * rect.height);
                for (let row = 0; row < rect.height; row += 1) {
                  const start = (rect.y + row) * fullWidth + rect.x;
                  cropped.set(permission.subarray(start, start + rect.width), row * rect.width);
                }
                permission = cropped;
              }
              programPublication = await renderNativeLayerProgramPublication(programSource, programSteps, signal, permission,
                frameKeep.operationRaster?.productInterior);
              if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
              if (!sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())) return Object.freeze({ status: 'stale' as const });
              if (activeCanonicalRegion) {
                pixelLockVerdict = verifyDocumentPixelsAgainstCanonicalRegion({
                  canonicalRegion: activeCanonicalRegion, rect,
                  beforeDocumentRgba: programSource.data, afterDocumentRgba: programPublication.sourceAfter.data,
                });
                if (!pixelLockVerdict.ok) {
                  return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.keepOutsideViolation });
                }
                const { postPermission, postReframe, after } = programPublication;
                if (postPermission && postReframe) {
                  const { measureOutsideMatteMaxDelta } = await import('@/lib/automation/generalImage/detailTransfer');
                  const rect = { x: 0, y: 0, width: after.width, height: after.height };
                  if (measureOutsideMatteMaxDelta(postReframe, after, rect, postPermission) !== 0) {
                    return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.keepOutsideViolation });
                  }
                }
              }
              const base = programPublication.base;
              if (isAdjustmentsOnlyKeep) {
                candidate = new Uint8Array(0);
                publishedForm = 'overlay';
              } else if (area && !programHasFrame) {
                for (let row = 0; row < rect.height; row += 1) {
                  native.set(base.data.subarray(row * rect.width * 4, (row + 1) * rect.width * 4),
                    ((rect.y + row) * fullWidth + rect.x) * 4);
                }
                candidate = native;
              } else {
                if (!sameFrameSize(base, frameSize)) return Object.freeze({ status: 'invalid' as const });
                candidate = base.data;
              }
            } else if (frameKeep.operationRaster) {
              const { renderRetainedOperationRaster } = await import('@/lib/automation/generalImage/operationPlanRunner');
              if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
              const rendered = renderRetainedOperationRaster(source, frameKeep.operationRaster);
              if (!sameFrameSize(rendered, frameSize)) return Object.freeze({ status: 'invalid' as const });
              candidate = rendered.data;
            } else if (frameKeep.localRaster) {
              const { renderRetainedLocalPhotoFrame } = await import('@/lib/automation/generalImage/localFrameRunner');
              if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
              candidate = renderRetainedLocalPhotoFrame(source, frameSize, frameKeep);
            } else {
              const matte = generalImageRetainedFrameMatte(frameKeep);
              candidate = new Uint8Array(checkedRgba8BufferByteLength(frameSize.width, frameSize.height));
              const renderRows = Math.max(1, Math.floor(65_536 / frameSize.width));
              for (let y = 0; y < frameSize.height; y += renderRows) {
                const strip = { y, height: Math.min(renderRows, frameSize.height - y) };
                candidate.set(renderGeneralImageFrame(source, frameSize, frameKeep.transform, matte, strip), y * frameSize.width * 4);
                await yieldCanvasHostSlice();
                if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
              }
            }
          } catch {
            return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'failed' as const });
          }
          layerWidth = frameSize.width;
          layerHeight = frameSize.height;
        } else if (area !== null) {
          if (target.width !== area.plan.documentWidth || target.height !== area.plan.documentHeight
            || pixels.width !== area.plan.requestWidth || pixels.height !== area.plan.requestHeight) {
            return Object.freeze({ status: 'invalid' as const });
          }
          const denseCandidate = await denseAreaCandidateBytesAsync(decoded, area.requestSourceRgba, form, signal);
          if (!denseCandidate) return Object.freeze({ status: 'cancelled' as const });
          const { cropRect } = area.plan;
          // Composite strictly through the canonical region at full document resolution.
          const effectiveCropFeatherMask = new Float32Array(cropRect.width * cropRect.height);
          const narrowedRegion = activeCanonicalRegion !== null && activeCanonicalRegion.sha256 !== area.canonicalRegion.sha256;
          for (let row = 0; row < cropRect.height; row += 1) {
            const docY = cropRect.y + row;
            const docRow = docY * target.width + cropRect.x;
            const localRow = row * cropRect.width;
            for (let col = 0; col < cropRect.width; col += 1) {
              const localIdx = localRow + col;
              if (activeCanonicalRegion !== null && activeCanonicalRegion.alpha8[docRow + col]! === 0) {
                effectiveCropFeatherMask[localIdx] = 0;
                continue;
              }
              const baseWeight = area.cropFeatherMask[localIdx]!;
              if (narrowedRegion && activeCanonicalRegion !== null) {
                const inward = inwardFeatherWeightAt(
                  activeCanonicalRegion.alpha8,
                  target.width,
                  target.height,
                  cropRect.x + col,
                  docY,
                  PIXEL_LOCK_INWARD_FEATHER_PX,
                );
                effectiveCropFeatherMask[localIdx] = baseWeight > 0 ? Math.min(baseWeight, inward) : inward;
              } else {
                effectiveCropFeatherMask[localIdx] = baseWeight;
              }
            }
          }
          const composite = compositeAreaEditPatch(
            area.cropOriginalRgba,
            effectiveCropFeatherMask,
            denseCandidate,
            cropRect.width,
            cropRect.height,
            pixels.width,
            pixels.height,
          );
          if (composite.outsideFeatherMaxDelta !== 0
            || measureOutsideFeatherMaxDelta(area.cropOriginalRgba, composite.compositedCropRgba, effectiveCropFeatherMask) !== 0) {
            return Object.freeze({
              status: 'invalid' as const,
              ...(explicitAreaKeep ? { reason: PIXEL_LOCK_COPY.keepOutsideViolation } : {}),
            });
          }
          if (composite.overlayLayerRgba !== null) {
            const sparseOverlayOk = await generalImageOverlayPixelsAreSparseAsync(composite.overlayLayerRgba, signal);
            if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
            if (!sparseOverlayOk) {
              return Object.freeze({ status: 'invalid' as const });
            }
            candidate = composite.overlayLayerRgba;
            layerWidth = cropRect.width;
            layerHeight = cropRect.height;
            layerOffset = { x: cropRect.x, y: cropRect.y };
            publishedForm = 'overlay';
          } else {
            let fullBefore: { width: number; height: number; data: Uint8Array };
            try {
              const readFullRectAsync = createDocumentRectReaderAsync(compositor, target, signal);
              const data = await readFullRectAsync({ x: 0, y: 0, width: target.width, height: target.height });
              fullBefore = { width: target.width, height: target.height, data };
              checkedRgba8BufferByteLength(fullBefore.width, fullBefore.height, 'General image full replacement');
            } catch {
              return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'failed' as const });
            }
            if (fullBefore.width !== target.width || fullBefore.height !== target.height) {
              return Object.freeze({ status: 'failed' as const });
            }
            const fullCandidate = fullBefore.data.slice();
            for (let row = 0; row < cropRect.height; row += 1) {
              const maskRow = row * cropRect.width;
              const dstRow = (cropRect.y + row) * target.width + cropRect.x;
              for (let col = 0; col < cropRect.width; col += 1) {
                if (effectiveCropFeatherMask[maskRow + col]! <= 0) continue;
                const srcIdx = (maskRow + col) * 4;
                const dstIdx = (dstRow + col) * 4;
                fullCandidate[dstIdx] = composite.compositedCropRgba[srcIdx]!;
                fullCandidate[dstIdx + 1] = composite.compositedCropRgba[srcIdx + 1]!;
                fullCandidate[dstIdx + 2] = composite.compositedCropRgba[srcIdx + 2]!;
                fullCandidate[dstIdx + 3] = composite.compositedCropRgba[srcIdx + 3]!;
              }
            }
            candidate = fullCandidate;
            layerWidth = target.width;
            layerHeight = target.height;
            publishedForm = 'replacement';
          }
        } else if (scaled !== null) {
          if (
            target.width !== scaled.plan.documentWidth
            || target.height !== scaled.plan.documentHeight
            || pixels.width !== scaled.plan.requestWidth
            || pixels.height !== scaled.plan.requestHeight
          ) {
            return Object.freeze({ status: 'invalid' as const });
          }
          const denseCandidate = await denseAreaCandidateBytesAsync(decoded, scaled.requestSourceRgba, form, signal);
          if (!denseCandidate) return Object.freeze({ status: 'cancelled' as const });
          const readRectAsync = createDocumentRectReaderAsync(compositor, target, signal);
          const readBoundsStrip = async (bounds: AreaEditRect, localStripY: number, stripHeight: number) => {
            const live = useEditorStore.getState();
            if (
              !generalImageSignalIsLive(signal)
              || live.document !== target
              || live.resourceBridge !== initialBridge
              || environment.compositor() !== compositor
              || !sourceIsCurrent(capture, live, compositor, environment.generation())
              || !generalImageBindingMatches(binding, live.document, environment.generation())
            ) {
              throw new Error('Source became stale during scaled publication.');
            }
            const stripData = await readRectAsync({
              x: bounds.x,
              y: bounds.y + localStripY,
              width: bounds.width,
              height: stripHeight,
            });
            const afterRead = useEditorStore.getState();
            if (
              !generalImageSignalIsLive(signal)
              || afterRead.document !== target
              || afterRead.resourceBridge !== initialBridge
              || environment.compositor() !== compositor
              || !sourceIsCurrent(capture, afterRead, compositor, environment.generation())
              || !generalImageBindingMatches(binding, afterRead.document, environment.generation())
            ) {
              throw new Error('Source became stale during scaled publication.');
            }
            return stripData;
          };
          let compositeResult: Awaited<ReturnType<typeof compositeWholePhotoStripsAsync>> = null;
          try {
            if (activeCanonicalRegion !== null) {
              // Locked region Keep: composite strictly through the canonical region at full document resolution
              // with a 2 px inward Euclidean feather; never rebuild permission from pixel differences.
              compositeResult = await compositeLockedRegionStripsAsync({
                documentWidth: target.width,
                documentHeight: target.height,
                requestWidth: pixels.width,
                requestHeight: pixels.height,
                workingSourceRgba: scaled.requestSourceRgba,
                workingCandidateRgba: denseCandidate,
                documentPermissionMaskAlpha8: activeCanonicalRegion.alpha8,
                onProgress: (completedStrips, totalStrips) => {
                  emitKeepProgress(0.08 + 0.72 * (completedStrips / Math.max(1, totalStrips)));
                },
                signal,
                readBoundsStrip,
              });
            } else {
              const cachedPlan = scaledChangePlans.get(binding);
              if (cachedPlan && cachedPlan.denseCandidate === null && cachedPlan.rgbaBase64 !== null) {
                cachedPlan.denseCandidate = decodeGeneralImagePixels({
                  width: scaled.plan.requestWidth,
                  height: scaled.plan.requestHeight,
                  rgbaBase64: cachedPlan.rgbaBase64,
                });
              }
              const precomputedPlan = cachedPlan?.denseCandidate && sameRgbaBytesFast(cachedPlan.denseCandidate, denseCandidate)
                ? cachedPlan
                : undefined;
              compositeResult = await compositeWholePhotoStripsAsync({
                documentWidth: target.width,
                documentHeight: target.height,
                requestWidth: pixels.width,
                requestHeight: pixels.height,
                workingSourceRgba: scaled.requestSourceRgba,
                workingCandidateRgba: denseCandidate,
                precomputedPlan,
                transferStripBuffers: true,
                onProgress: (completedStrips, totalStrips) => {
                  emitKeepProgress(0.08 + 0.72 * (completedStrips / Math.max(1, totalStrips)));
                },
                signal,
                readBoundsStrip,
              });
            }
          } catch {
            if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
            const live = useEditorStore.getState();
            if (
              live.document !== target
              || live.resourceBridge !== initialBridge
              || environment.compositor() !== compositor
              || !sourceIsCurrent(capture, live, compositor, environment.generation())
              || !generalImageBindingMatches(binding, live.document, environment.generation())
            ) {
              return Object.freeze({ status: 'stale' as const });
            }
            return Object.freeze({ status: 'failed' as const });
          }
          if (!compositeResult) {
            return Object.freeze({
              status: signal.aborted ? 'cancelled' as const : 'invalid' as const,
              ...(!signal.aborted && activeCanonicalRegion !== null ? { reason: PIXEL_LOCK_COPY.keepOutsideViolation } : {}),
            });
          }
          if (compositeResult.outsideFeatherMaxDelta !== 0 || compositeResult.changedPixels <= 0) {
            return Object.freeze({
              status: 'invalid' as const,
              ...(activeCanonicalRegion !== null ? { reason: PIXEL_LOCK_COPY.keepOutsideViolation } : {}),
            });
          }
          if (
            compositeResult.form === 'overlay'
            && compositeResult.bounds.width === target.width
            && compositeResult.bounds.height === target.height
            && compositeResult.sparseOverlayVerified !== true
          ) {
            const sparseFullOk = await generalImageOverlayPixelsAreSparseAsync(compositeResult.rgba, signal);
            if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
            if (!sparseFullOk) {
              return Object.freeze({ status: 'invalid' as const });
            }
          }
          candidate = compositeResult.rgba;
          layerWidth = compositeResult.bounds.width;
          layerHeight = compositeResult.bounds.height;
          layerOffset = { x: compositeResult.bounds.x, y: compositeResult.bounds.y };
          publishedForm = compositeResult.form;
        } else {
          if (!upscaleKeep && (pixels.width !== target.width || pixels.height !== target.height)) return Object.freeze({ status: 'invalid' as const });
          candidate = upscaleKeep ? decoded : decoded.slice();
          layerWidth = pixels.width;
          layerHeight = pixels.height;
        }

        // ONE shared pre-commit verification gate for EVERY publish path (crop/area, scaled/strips, and full-frame):
        // verifies the document's exact pixels before and after against the immutable canonical region.
        if (activeCanonicalRegion !== null && programPublication === null) {
          const layerRect: AreaEditRect = { x: layerOffset.x, y: layerOffset.y, width: layerWidth, height: layerHeight };
          const readRectAsync = createDocumentRectReaderAsync(compositor, target, signal);
          let verdict: CanonicalRegionDocumentVerdict | null;
          try {
            verdict = await verifyDocumentStripsAgainstCanonicalRegion({
              canonicalRegion: activeCanonicalRegion,
              rect: layerRect,
              committedLayerRgba: candidate,
              form: publishedForm,
              verifyStrip: (stripInput) => verifyDocumentPixelsAgainstCanonicalRegion(stripInput),
              readBeforeStrip: async (stripRect) => {
                if (
                  area !== null
                  && publishedForm === 'overlay'
                  && stripRect.x >= area.plan.cropRect.x
                  && stripRect.y >= area.plan.cropRect.y
                  && stripRect.x + stripRect.width <= area.plan.cropRect.x + area.plan.cropRect.width
                  && stripRect.y + stripRect.height <= area.plan.cropRect.y + area.plan.cropRect.height
                ) {
                  return sliceRgbaRect(area.cropOriginalRgba, area.plan.cropRect.width, {
                    x: stripRect.x - area.plan.cropRect.x,
                    y: stripRect.y - area.plan.cropRect.y,
                    width: stripRect.width,
                    height: stripRect.height,
                  });
                }
                return readRectAsync(stripRect);
              },
              signal,
            });
          } catch {
            return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'failed' as const });
          }
          if (!verdict) {
            return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'invalid' as const });
          }
          if (!verdict.ok) {
            return Object.freeze({
              status: 'invalid' as const,
              ...(explicitAreaKeep ? { reason: verdict.reason ?? PIXEL_LOCK_COPY.keepOutsideViolation } : {}),
            });
          }
          pixelLockVerdict = verdict;
        }
        const canonical = activeCanonicalRegion && resolvedCanonicalKey && pixelLockVerdict
          ? Object.freeze({ canonicalRegionKey: resolvedCanonicalKey, canonicalRegion: activeCanonicalRegion, verdict: pixelLockVerdict })
          : undefined;
        if (activeCanonicalRegion && !canonical) return Object.freeze({ status: 'invalid' as const });
        const keepScope: VerifiedKeepScope = frameKeep ? Object.freeze({ kind: 'keep-local-frame', receipt: frameKeep, output: frameSize, canonical, localProgram: frameLocalProgram })
          : upscaleKeep ? Object.freeze({ kind: 'keep-local-upscale', receipt: upscaleKeep })
          : canonical ? Object.freeze({ kind: 'canonical-region' as const, ...canonical })
          : verifiedWholePhotoFlag !== null
            ? Object.freeze({
                kind: 'whole-photo' as const,
                wholePhotoScope: verifiedWholePhotoFlag,
              })
            : Object.freeze({
                kind: 'keep-local-program' as const,
                localProgramScope: verifiedLocalProgramScope!,
                localProgramKeep: localProgramKeep!,
              });

        if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
        if (!generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return Object.freeze({ status: 'stale' as const });
        const rasterLayer = createRasterLayer({
          name: sanitizeFileName(name.trim() || 'General image candidate'),
          width: layerWidth,
          height: layerHeight,
          offset: layerOffset,
        });
        const maskedToneNode = maskedTone && mapCreativeAssignmentTreatmentV1(
          { kind: 'exposure', exposureMilliEv: maskedTone.exposureMilliEv }, `${rasterLayer.id}-exposure`,
        );
        if (maskedTone && !maskedToneNode) return Object.freeze({ status: 'invalid' as const });

        const makeMaskResource = (
          rawMask: Uint8Array, maskSize: { readonly width: number; readonly height: number },
          offset?: { readonly x: number; readonly y: number },
        ): NativeAdjustmentMaskResource => {
          const retainedCopy = rawMask.slice();
          return {
            retained: [{ key: retainedCopy, bytes: retainedCopy.byteLength }],
            readCoverage: () => {
              const coverage = new Float32Array(layerWidth * layerHeight);
              if (offset) {
                for (let y = 0; y < maskSize.height; y += 1) {
                  const row = (layerHeight - offset.y - y - 1) * layerWidth + offset.x;
                  for (let x = 0; x < maskSize.width; x += 1) {
                    coverage[row + x] = retainedCopy[y * maskSize.width + x]! / 255;
                  }
                }
                return coverage;
              }
              for (let y = 0; y < layerHeight; y += 1) {
                const sourceY = Math.min(maskSize.height - 1, Math.floor((y + 0.5) * maskSize.height / layerHeight));
                for (let x = 0; x < layerWidth; x += 1) {
                  const sourceX = Math.min(maskSize.width - 1, Math.floor((x + 0.5) * maskSize.width / layerWidth));
                  coverage[(layerHeight - y - 1) * layerWidth + x] = retainedCopy[sourceY * maskSize.width + sourceX]! / 255;
                }
              }
              return coverage;
            },
          };
        };

        const stagedLayers: CompositionLayer[] = [];
        let retainedMaskBytes = 0;

        if (isAdjustmentsOnlyKeep && (frameKeep?.operationRaster?.tone.length ?? 0) > 0) {
          const toneEffects = [];
          for (const tone of frameKeep!.operationRaster!.tone) {
            const node = mapCreativeAssignmentTreatmentV1(tone, `${rasterLayer.id}-tone-${tone.kind}`);
            if (!node) return Object.freeze({ status: 'invalid' as const });
            toneEffects.push(node);
          }
          const toneAdjLayer = createAdjustmentLayer({
            name: rasterLayer.name,
            width: layerWidth,
            height: layerHeight,
            adjustmentSelection: 'ignore',
            effects: toneEffects,
          });
          stagedLayers.push({ layer: toneAdjLayer, pixels: null, mask: null });
        }

        if (maskedTone && maskedToneNode) {
          const toneLayer = {
            ...createAdjustmentLayer({
              name: rasterLayer.name,
              width: layerWidth,
              height: layerHeight,
              adjustmentSelection: 'ignore',
              effects: [maskedToneNode],
            }),
            hasMask: true,
          };
          const maskResource = makeMaskResource(maskedTone.mask, maskedTone.size);
          retainedMaskBytes += maskedTone.mask.byteLength;
          stagedLayers.push({ layer: toneLayer, pixels: null, mask: null, maskResource });
        }

        const addAdjustment = (adj: GeneralImageRetainedMaskedAdjustment, offset?: { readonly x: number; readonly y: number }) => {
          const baseNode = createAdjustmentNode(adj.node.type);
          const params = { ...baseNode.params, ...adj.node.params };
          if (offset && adj.node.type === 'exposure' && params.studioLightField) {
            params.studioLightFieldBounds = [
              offset.x / layerWidth, offset.y / layerHeight,
              adj.maskSize.width / layerWidth, adj.maskSize.height / layerHeight,
            ];
          }
          const mergedNode = {
            ...baseNode,
            params,
            ...(adj.node.opacity !== undefined ? { opacity: adj.node.opacity } : {}),
          };
          // An opaque mask over the entire photo has the same effect as an unmasked node.
          // Installing it would allocate a native mask and its backing texture for each adjustment.
          const fullCoverage = isAdjustmentsOnlyKeep && frameKeep && activeCanonicalRegion === null
            && !adj.nativeWriteLimit && sameFrameSize(adj.maskSize, frameKeep.transform.output)
            && adj.mask?.every(value => value === 255);
          const mask = fullCoverage ? null : adj.mask;
          const adjLayer = {
            ...createAdjustmentLayer({
              name: sanitizeFileName(adj.name.trim() || baseNode.type),
              width: layerWidth,
              height: layerHeight,
              adjustmentSelection: 'ignore',
              effects: [mergedNode],
            }),
            hasMask: mask !== null,
          };
          if (mask !== null) {
            const maskResource = makeMaskResource(mask, adj.maskSize, offset);
            retainedMaskBytes += mask.byteLength;
            stagedLayers.push({ layer: adjLayer, pixels: null, mask: null, maskResource });
          } else {
            stagedLayers.push({ layer: adjLayer, pixels: null, mask: null });
          }
        };
        let retainedPatchBytes = 0;
        if (programPublication) {
          for (const item of programPublication.layers) {
            if (item.kind === 'adjust') {
              addAdjustment(item.adjustment, area && !programHasFrame ? programOffset : undefined);
            } else {
              const { raster, x, y, erase } = item;
              stagedLayers.push({
                layer: createRasterLayer({
                  name: erase ? GENERAL_IMAGE_LAYER_PROGRAM_COPY.keepPatchEraseLayer : GENERAL_IMAGE_LAYER_PROGRAM_COPY.keepPatchLayer,
                  width: raster.width, height: raster.height,
                  offset: { x: x + programOffset.x, y: y + programOffset.y },
                  ...(erase ? { blendMode: 'erase' as const } : {}),
                }),
                pixels: raster.data, mask: null,
              });
              retainedPatchBytes += raster.data.byteLength;
            }
          }
        } else {
          for (const adj of retainedAdjustments) addAdjustment(adj);
        }

        if (!isAdjustmentsOnlyKeep) {
          for (const tone of frameKeep?.operationRaster?.tone ?? []) {
            const node = mapCreativeAssignmentTreatmentV1(tone, `${rasterLayer.id}-${tone.kind}`);
            if (!node) return Object.freeze({ status: 'invalid' as const });
            rasterLayer.effects.push(node);
          }
        }

        const addedLayers = isAdjustmentsOnlyKeep
          ? stagedLayers.map(item => item.layer)
          : [rasterLayer, ...stagedLayers.map(item => item.layer)];
        if (addedLayers.length === 0) return Object.freeze({ status: 'invalid' as const });
        const primaryLayer = addedLayers[addedLayers.length - 1]!;
        const stagedMasks = stagedLayers.filter(item => item.layer.hasMask);
        const modelOnlyAdjustments = addedLayers.filter(layer => layer.type === 'adjustment' && !layer.hasMask);
        const modelOnlyResourcesAbsent = () => modelOnlyAdjustments.every(layer => compositor.layerResourceAbsent(layer.id));

        // A full replacement hides source roots so transparent output pixels are not refilled; an area overlay or adjustments-only Keep keeps roots visible.
        const hiddenSource = publishedForm === 'replacement' && !isAdjustmentsOnlyKeep
          ? { ...target, layers: target.layers.map(sourceLayer => sourceLayer.parentId === null ? { ...sourceLayer, visible: false } : sourceLayer) }
          : target;
        // Scale canvas metadata with the regular geometry plan. The hidden source layers retain their native resources.
        const metadataSource = upscaleKeep || frameKeep && !sameFrameSize(target, frameSize)
          ? { ...target, layers: [], activeLayerId: null } : null;
        const metadataScaleSize = frameKeep?.resizeSource ? frameSize : pixels;
        const geometry = metadataSource
          ? planDocumentGeometry(metadataSource, frameKeep && !frameKeep.resizeSource
            ? { kind: 'resize-canvas', ...frameSize, anchor: 'top-left' }
            : { kind: 'scale-image', width: metadataScaleSize.width, height: metadataScaleSize.height })
          : null;
        if (geometry && geometry.kind !== 'planned') return Object.freeze({ status: 'invalid' as const });
        const documentForDraft = geometry ? { ...geometry.after, layers: hiddenSource.layers, activeLayerId: hiddenSource.activeLayerId } : hiddenSource;
        let draft = { ...addedLayers.reduce((acc, nextLayer) => addLayer(acc, nextLayer), documentForDraft), revision: target.revision };
        const selectionGrowth = geometry?.selectionPlan && target.selection ? geometry.selectionPlan.outputBytes - target.selection.data.byteLength : 0;
        const admission = admitPredictedDocumentByteGrowth({
          beforeDocument: target,
          predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft) + selectionGrowth,
          historyBytes: historyBefore.estimatedMemoryBytes,
          additionalCommandHistoryBytes: candidate.byteLength + retainedMaskBytes + retainedPatchBytes,
          // History and the document share the live selection mask: charge it once.
          history: historyBefore,
          afterKeepsLiveSelection: target.selection !== null && draft.selection?.data.buffer === target.selection.data.buffer,
        });
        if (!admission.admitted) return Object.freeze({ status: 'failed' as const });
        if (geometry && metadataSource) {
          const resized = materializeDocumentGeometryPlan(geometry, metadataSource);
          if (!resized) return Object.freeze({ status: 'failed' as const });
          draft = { ...draft, selection: resized.selection };
        }
        const installedBridgeRef: { current: LayerResourceBridge | null } = { current: null };
        const dispose = () => {
          for (const added of [...addedLayers].reverse()) {
            try { installedBridgeRef.current?.disposeLayer(added.id); } catch { /* A refused provisional resource must not publish. */ }
          }
        };
        const installInitial = async () => {
          const live = useEditorStore.getState();
          const bridge = live.resourceBridge;
          const installPixelsAsync = bridge?.installLayerPixelsCheckedAsync;
          const installPixelsSync = bridge?.installLayerPixelsChecked;
          if (
            !generalImageSignalIsLive(signal)
            || bridge !== initialBridge
            || (!isAdjustmentsOnlyKeep && !installPixelsAsync && !installPixelsSync)
            || !sourceIsCurrent(capture, live, compositor, environment.generation())
            || !generalImageBindingMatches(binding, live.document, environment.generation())
          ) {
            throw new Error('General image candidate lost its checked publication boundary.');
          }
          if (!isAdjustmentsOnlyKeep) {
            const installedRaster = installPixelsAsync
              ? await installPixelsAsync.call(bridge, rasterLayer, layerWidth, layerHeight, candidate, {
                  signal,
                  onProgress: (fraction) => emitKeepProgress(0.8 + 0.2 * fraction),
                })
              : installPixelsSync!.call(bridge, rasterLayer, layerWidth, layerHeight, candidate);
            if (installedRaster !== true) {
              throw new Error('General image candidate lost its checked publication boundary.');
            }
          }
          if (stagedLayers.length > 0 && !installCompositionResources(bridge, stagedLayers)) {
            throw new Error('General image adjustment layer lost its checked publication boundary.');
          }
          installedBridgeRef.current = bridge;
        };
        const redo = () => {
          const bridge = useEditorStore.getState().resourceBridge;
          if (!bridge) throw new Error('General image candidate could not restore its checked resource.');
          if (!isAdjustmentsOnlyKeep) {
            const installPixels = bridge.installLayerPixelsChecked;
            if (!installPixels || installPixels.call(bridge, rasterLayer, layerWidth, layerHeight, candidate) !== true) {
              throw new Error('General image candidate could not restore its checked resource.');
            }
          }
          if (stagedLayers.length > 0 && !installCompositionResources(bridge, stagedLayers)) {
            if (!isAdjustmentsOnlyKeep) {
              try { bridge.disposeLayer(rasterLayer.id); } catch { /* The restore error remains authoritative. */ }
            }
            throw new Error('The LayerProgram could not restore its checked resource.');
          }
          installedBridgeRef.current = bridge;
        };
        installedBridgeRef.current = initialBridge;
        try { await installInitial(); } catch {
          dispose();
          return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'failed' as const });
        }
        const maskVerified = stagedMasks.length > 0
          ? captureNativeStageAddedState(compositor, initialBridge, stagedMasks.map(item => ({ ...item, kind: 'added' as const })))
          : null;
        if (stagedMasks.length > 0 && !maskVerified) { dispose(); return Object.freeze({ status: 'failed' as const }); }
        const installedResourcesList = addedLayers.filter(layer => layer.type !== 'adjustment' || layer.hasMask)
          .map(added => compositor.captureLayerResourceWitness(added.id, added.sourceSize.w, added.sourceSize.h));
        if (installedResourcesList.some(item => !item)) { dispose(); return Object.freeze({ status: 'failed' as const }); }
        const installedResources = installedResourcesList as readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[];
        const beforeCommit = useEditorStore.getState();
        if (!generalImageSignalIsLive(signal)) { dispose(); return Object.freeze({ status: 'cancelled' as const }); }
        if (beforeCommit.document !== target || beforeCommit.resourceBridge !== initialBridge
          || !sourceIsCurrent(capture, beforeCommit, compositor, environment.generation())
          || environment.compositor() !== compositor || environment.generation() !== capture.generation
          || installedResources.some(item => !compositor.layerResourceWitnessMatches(item))
          || !modelOnlyResourcesAbsent() || maskVerified && !maskVerified()
          || !generalImageBindingMatches(binding, beforeCommit.document, environment.generation())) { dispose(); return Object.freeze({ status: 'stale' as const }); }
        const label = upscaleKeep ? GENERAL_IMAGE_UPSCALE_COPY.keepHistory : GENERAL_IMAGE_KEEP_HISTORY_LABEL;
        let commitAttempted = false;
        try {
          commitAttempted = true;
          const witness = commitKeepDocument({
            label,
            target,
            draft,
            redo,
            undo: () => {
              const bridge = useEditorStore.getState().resourceBridge;
              for (const added of [...addedLayers].reverse()) bridge?.disposeLayer(added.id);
            },
            bytes: candidate.byteLength + retainedMaskBytes + retainedPatchBytes,
            options: mutation,
            scope: keepScope,
          });
          const published = useEditorStore.getState();
          const command = commandPublishedForWitness(witness);
          if (witness?.documentId === target.id && witness.revision === target.revision + 1
            && published.document?.id === target.id && published.document.revision === witness.revision
            && command !== null && command === commandPublishedForDocument(published.document)
            && published.history.undoStack.includes(command) && !historyBefore.undoStack.includes(command)
            && addedLayers.every(added => published.document!.layers.some(publishedLayer => publishedLayer.id === added.id))
            && published.resourceBridge === initialBridge && published.documentReplacementEpoch === initial.documentReplacementEpoch
            && environment.compositor() === compositor && environment.generation() === capture.generation
            && modelOnlyResourcesAbsent() && (!maskVerified || maskVerified())
            && sourceResourcesMatch(capture, target) && installedResources.every(item => compositor.layerResourceWitnessMatches(item))) {
            const commandTitle = upscaleKeep ? null : historyTitleForGeneralImageKeep(name, label);
            if (commandTitle) setHistoryCommandTitle(command, commandTitle);
            const sourceKey = sourceKeyFor(published, compositor, environment.generation());
            if (!sourceKey) return Object.freeze({ status: 'uncertain' as const });
            const carriedRegion = activeCanonicalRegion ?? area?.canonicalRegion ?? scaled?.canonicalRegion ?? null;
            const carriedKey = resolvedCanonicalKey ?? area?.canonicalRegionKey ?? scaled?.canonicalRegionKey ?? null;
            const carriedStored = carriedKey ? canonicalRegionStore.get(carriedKey) ?? null : null;
            const carriedOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(carriedStored?.origin);
            const carriedIsWholePhoto = carriedRegion !== null && isWholePhotoCanonicalRegion(carriedRegion);
            if (area !== null && !carriedIsWholePhoto && !programHasFrame) {
              rememberPublishedAreaContinuity(sourceKey, {
                plan: area.plan,
                cropFeatherMask: area.cropFeatherMask,
                canonicalRegion: activeCanonicalRegion ?? area.canonicalRegion,
                canonicalRegionKey: resolvedCanonicalKey ?? area.canonicalRegionKey,
                origin: carriedOrigin,
                selectionName: area.selectionName,
              });
            }
            if (scaled !== null && !programHasFrame) {
              rememberPublishedScaledContinuity(sourceKey, {
                plan: scaled.plan,
                canonicalRegion: carriedIsWholePhoto ? null : (activeCanonicalRegion ?? scaled.canonicalRegion),
                canonicalRegionKey: carriedIsWholePhoto ? null : (resolvedCanonicalKey ?? scaled.canonicalRegionKey),
                canonicalRegionOrigin: carriedIsWholePhoto ? null : (carriedKey ? carriedOrigin : null),
              });
            } else if (area === null && activeCanonicalRegion !== null && resolvedCanonicalKey !== null && !carriedIsWholePhoto && !programHasFrame) {
              rememberPublishedCanonicalContinuity(sourceKey, {
                canonicalRegion: activeCanonicalRegion,
                canonicalRegionKey: resolvedCanonicalKey,
                origin: carriedOrigin,
              });
            }
            if (onUndo) observeHistoryCommandUndo(command, onUndo);
            return Object.freeze({
              status: 'published' as const,
              historyEntryId: `general-image-${primaryLayer.id}`,
              layerId: primaryLayer.id,
              form: publishedForm,
              binding,
              sourceKey,
              ...(pixelLockVerdict ? { pixelLockVerdict } : {}),
            });
          }
          if (addedLayers.some(added => published.document?.layers.some(candidateLayer => candidateLayer.id === added.id))
            || (command !== null && published.history.undoStack.includes(command))) return Object.freeze({ status: 'uncertain' as const });
        } catch {
          const live = useEditorStore.getState();
          if (commitAttempted || addedLayers.some(added => live.document?.layers.some(candidateLayer => candidateLayer.id === added.id))) return Object.freeze({ status: 'uncertain' as const });
        }
        dispose();
        return Object.freeze({ status: 'failed' as const });
      }, { signal })
        .catch(() => Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'unavailable' as const }))
        .finally(() => emitKeepProgress(null));
    },
    // ── 6. Staged Native Compositions ─────────────────────────────────────────
    stageComposition: async ({ binding, source, plan, regions, protectionMask, canonicalRegionKey, areaEdit, areaOrigin, wholePhotoScope, signal }: Parameters<NonNullable<GeneralImageCanvasPort['stageComposition']>>[0]): Promise<GeneralImageStagedComposition | GeneralImageCompositionRefusal | null> => {
      if (!generalImageSignalIsLive(signal)
        || (protectionMask !== null && (source.width !== protectionMask.width || source.height !== protectionMask.height))) return null;
      let stagedPlan: GeneralImageCompositionPlan;
      try {
        if (plan.kind === 'masked-adjustment' && plan.adjustment === 'color-balance' && !adjustmentValuesAreNative(plan)) return null;
        stagedPlan = clonePlan(plan);
      } catch { return null; }
      return automationExecutionGate.runExclusive(async () => {
        if (!generalImageSignalIsLive(signal)) return null;
        const current = useEditorStore.getState();
        const target = current.document;
        const bridge = current.resourceBridge;
        const capture = captures.get(binding);
        const compositor = environment.compositor();
        if (!target || !bridge || !capture || !compositor || source.role !== 'source'
          || !sourceIsCurrent(capture, current, compositor, environment.generation())
          || !generalImageBindingMatches(binding, target, environment.generation())) return null;
        const regionId = stagedPlan.regionId;
        const region = regions.find(candidate => candidate.id === regionId) ?? null;
        if (!region || regions.some(candidate => candidate.taskId !== region.taskId || candidate.intentEpoch !== region.intentEpoch)) return null;
        retryNativeOrphans();
        let allocationBytes = predictedCompositionBytes(stagedPlan, source);
        if (allocationBytes === null || stagedCompositions.size + nativeOrphans.size >= MAX_STAGED_COMPOSITIONS
          || allocationBytes > MAX_STAGED_COMPOSITION_BYTES - stagedCompositionBytes) return null;
        const stagedSource = Object.freeze({ ...source });
        const currentPixels = readPixelOnlyDocumentOutput('general-image-capture', target, (document) => compositor.readCompositePixelsSrgb(document));
        const suppliedPixels = decodeGeneralImagePixels(stagedSource);
        if (currentPixels.width !== stagedSource.width || currentPixels.height !== stagedSource.height || !suppliedPixels || !sameBytes(currentPixels.data, suppliedPixels)) return null;
        let sourceDigest: string;
        try { sourceDigest = await sha256Bytes(suppliedPixels); } catch { return null; }
        if (sourceDigest !== region.sourceSha256 || !generalImageSignalIsLive(signal)
          || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
          || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return null;
        // Record the stage's canonical area key or explicit whole-photo scope at creation.
        const bindingBaseKey = bindingCanonicalRegionKeys.get(binding) ?? null;
        let baseStoredRegion: CanonicalApprovedRegion | null = null;
        let baseStoredOrigin: GeneralImageAreaOrigin | null = null;
        if (bindingBaseKey !== null) {
          const baseStored = canonicalRegionStore.get(bindingBaseKey) ?? null;
          if (!baseStored || baseStored.documentId !== target.id || baseStored.region.width !== target.width || baseStored.region.height !== target.height || !(await verifyCanonicalApprovedRegion(baseStored.region))) return null;
          baseStoredRegion = baseStored.region;
          baseStoredOrigin = baseStored.origin;
        }
        let finalCanonicalRegion: CanonicalApprovedRegion | null = null;
        let resolvedCanonicalRegionKey: string | null = null;
        let resolvedWholePhotoScope: GeneralImageWholePhotoFlag | null = null;
        if (canonicalRegionKey !== undefined) {
          if (typeof canonicalRegionKey !== 'string' || canonicalRegionKey.length === 0) return null;
          const stored = canonicalRegionStore.get(canonicalRegionKey) ?? null;
          if (!stored || stored.documentId !== target.id || stored.region.width !== target.width || stored.region.height !== target.height || !(await verifyCanonicalApprovedRegion(stored.region))) return null;
          if (baseStoredRegion !== null) {
            for (let i = 0; i < stored.region.alpha8.length; i += 1) {
              if (stored.region.alpha8[i]! > 0 && baseStoredRegion.alpha8[i]! === 0) return null;
            }
          }
          finalCanonicalRegion = stored.region;
          resolvedCanonicalRegionKey = canonicalRegionKey;
          if (protectionMask !== null) {
            const decodedMask = decodeGeneralImagePixels(protectionMask);
            if (!decodedMask) return null;
            const intersected = await intersectCanonicalApprovedRegion(finalCanonicalRegion, decodedMask);
            if (intersected.sha256 !== finalCanonicalRegion.sha256) {
              finalCanonicalRegion = intersected;
              const intersectedOrigin: GeneralImageAreaOrigin = stored.origin === 'person' && resolveGeneralImageAreaOrigin(areaOrigin) === 'person' ? 'person' : 'engine';
              resolvedCanonicalRegionKey = storeCanonicalRegion(target.id, intersected, intersectedOrigin);
            }
          }
        } else if (areaEdit === true) {
          return null;
        } else {
          if (protectionMask !== null) {
            const decodedMask = decodeGeneralImagePixels(protectionMask);
            if (!decodedMask) return null;
            finalCanonicalRegion = await createCanonicalApprovedRegion(decodedMask, source.width, source.height);
          }
          let usedEngineRegionForScope = false;
          if (stagedPlan.kind === 'layer-transform') {
            if (finalCanonicalRegion === null && baseStoredRegion === null) {
              if (isGeneralImageWholePhotoFlag(wholePhotoScope)) {
                resolvedWholePhotoScope = wholePhotoScope;
              } else {
                // layer-transform hides all source roots; without a verified area or a recorded whole-photo click, refuse staging.
                return null;
              }
            }
          } else if (stagedPlan.kind !== 'text-behind-subject') {
            const rawRegionAlpha = decodeGeneralImageBytes(region.alpha8Base64, source.width * source.height);
            if (!rawRegionAlpha) return null;
            const regionCanonical = await createCanonicalApprovedRegion(rawRegionAlpha, source.width, source.height);
            finalCanonicalRegion = finalCanonicalRegion !== null
              ? await intersectCanonicalApprovedRegion(finalCanonicalRegion, regionCanonical.alpha8)
              : regionCanonical;
            usedEngineRegionForScope = true;
          } else if (finalCanonicalRegion === null && baseStoredRegion === null) {
            if (isGeneralImageWholePhotoFlag(wholePhotoScope)) {
              resolvedWholePhotoScope = wholePhotoScope;
            } else {
              const rawRegionAlpha = decodeGeneralImageBytes(region.alpha8Base64, source.width * source.height);
              if (!rawRegionAlpha) return null;
              const backgroundAlpha = new Uint8Array(rawRegionAlpha.length);
              for (let i = 0; i < rawRegionAlpha.length; i += 1) backgroundAlpha[i] = rawRegionAlpha[i]! > 0 ? 0 : 255;
              finalCanonicalRegion = await createCanonicalApprovedRegion(backgroundAlpha, source.width, source.height);
              usedEngineRegionForScope = true;
            }
          }
          if (baseStoredRegion !== null) {
            finalCanonicalRegion = finalCanonicalRegion !== null
              ? await intersectCanonicalApprovedRegion(baseStoredRegion, finalCanonicalRegion.alpha8)
              : baseStoredRegion;
          }
          if (finalCanonicalRegion !== null) {
            const stageOrigin: GeneralImageAreaOrigin = !usedEngineRegionForScope
              && (baseStoredOrigin === null || baseStoredOrigin === 'person')
              && (protectionMask !== null ? resolveGeneralImageAreaOrigin(areaOrigin) === 'person' : baseStoredOrigin === 'person')
              ? 'person'
              : 'engine';
            resolvedCanonicalRegionKey = storeCanonicalRegion(target.id, finalCanonicalRegion, stageOrigin);
          }
          if (isGeneralImageWholePhotoFlag(wholePhotoScope)) {
            resolvedWholePhotoScope = wholePhotoScope;
          }
        }
        if (!generalImageSignalIsLive(signal)) return null;
        if (resolvedCanonicalRegionKey === null && resolvedWholePhotoScope === null) return null;
        const layers = layersForPlan(stagedPlan, stagedSource, region, protectionMask);
        if (!layers || !generalImageSignalIsLive(signal)) return null;
        if (stagedPlan.kind === 'text-behind-subject' && layers[0]?.pixels) {
          const refusal = textVisibility(layers[0].pixels, suppliedPixels, region, protectionMask);
          if (refusal === undefined) return null;
          if (refusal) return refusal;
        }
        const draft = stagedCompositionDocument(target, layers, stagedPlan.kind === 'layer-transform');
        allocationBytes += Math.max(0, estimateDocumentRetainedBytes(draft) - estimateDocumentRetainedBytes(target));
        if (allocationBytes > MAX_STAGED_COMPOSITION_BYTES - stagedCompositionBytes) return null;
        const historyBytes = compositionLayerBytes(layers);
        const admission = admitPredictedDocumentByteGrowth({
          beforeDocument: target,
          predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
          historyBytes: current.history.estimatedMemoryBytes,
          additionalCommandHistoryBytes: historyBytes,
          history: current.history,
          afterKeepsLiveSelection: target.selection !== null && draft.selection?.data.buffer === target.selection.data.buffer,
        });
        if (!admission.admitted || !generalImageSignalIsLive(signal)) return null;
        if (!installCompositionResources(bridge, layers)) return null;
        let witnessed: readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[] | null = null;
        try {
          const witnesses = layers.map(item => compositor.captureLayerResourceWitness(item.layer.id, item.layer.sourceSize.w, item.layer.sourceSize.h));
          if (witnesses.some(witness => !witness) || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
            || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
            || !generalImageSignalIsLive(signal)) throw new Error('stage-stale');
          witnessed = witnesses as readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[];
          const raw = readPixelOnlyDocumentOutput('general-image-capture', draft, (document) => compositor.readCompositePixelsSrgb(document));
          const pixels = await encodeGeneralImagePixelsAsync(raw.width, raw.height, raw.data);
          if (!pixels || raw.width !== source.width || raw.height !== source.height
            || !previewRespectsProtection(source, pixels, finalCanonicalRegion)
            || !generalImageSignalIsLive(signal)
            || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
            || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
            || witnessed.some(witness => !compositor.layerResourceWitnessMatches(witness))) throw new Error('stage-preview-stale');
          const stagedId = `general-image-composition-${nextStagedComposition++}`;
          const staged = Object.freeze({
            binding,
            capture,
            compositor,
            bridge,
            document: draft,
            plan: stagedPlan,
            source: stagedSource,
            layers,
            witnesses: witnessed,
            pixels,
            allocationBytes,
            areaEdit: resolvedCanonicalRegionKey !== null,
            canonicalRegionKey: resolvedCanonicalRegionKey,
            wholePhotoScope: resolvedWholePhotoScope,
          });
          stagedCompositions.set(stagedId, staged);
          stagedCompositionBytes += allocationBytes;
          return Object.freeze({
            stagedId,
            pixels: Object.freeze({ ...pixels }),
            plan: stagedPlan,
            canonicalRegionKey: resolvedCanonicalRegionKey,
            ...(resolvedWholePhotoScope ? { wholePhotoScope: resolvedWholePhotoScope } : {}),
          });
        } catch {
          releaseCompositionResources(bridge, layers);
          return null;
        }
      }, { signal }).catch(() => null);
    },
    stageNativeAdjustmentStep: async (input: GeneralImageNativeAdjustmentStageInput) => {
      if (!generalImageSignalIsLive(input.signal) || !generalImagePixelsAreAdmissible(input.source)) return null;
      return automationExecutionGate.runExclusive(async () => {
        const state = useEditorStore.getState(), compositor = environment.compositor(), target = state.document, bridge = state.resourceBridge;
        const capture = captures.get(input.binding);
        const current = () => compositor !== null && target !== null && bridge !== null && capture !== undefined
          && sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
          && generalImageBindingMatches(input.binding, useEditorStore.getState().document, environment.generation());
        if (!compositor || !target || !bridge || !capture || !current()) return null;
        retryNativeOrphans();
        const orphanKey = Object.freeze({}); let reservedBytes = 0;
        const refund = (bytes: number) => { if (!nativeOrphans.has(orphanKey)) stagedCompositionBytes = Math.max(0, stagedCompositionBytes - bytes); };
        const releaseNative = (layers: readonly CompositionLayer[], prepared?: PreparedNativeStage) => {
          const remaining = new Set(layers.map(item => item.layer.id));
          const cleanup = () => {
            if (prepared) {
              if (!prepared.releasePreview()) return false;
              try { prepared.retire(); return true; } catch { return false; }
            }
            for (const id of [...remaining]) { try { bridge.disposeLayer(id); remaining.delete(id); } catch { /* Retain failed native allocations until cleanup succeeds. */ } }
            return remaining.size === 0;
          };
          if (!cleanup()) nativeOrphans.set(orphanKey, { cleanup, bytes: reservedBytes });
          else nativeOrphans.delete(orphanKey);
        };
        const native = await stageGeneralImageNativeAdjustment(input, { target, compositor, bridge, historyBytes: state.history.estimatedMemoryBytes,
          isCurrent: current,
          reserve: bytes => {
            if (stagedCompositions.size + nativeOrphans.size >= MAX_STAGED_COMPOSITIONS || bytes > MAX_STAGED_COMPOSITION_BYTES - stagedCompositionBytes) return false;
            reservedBytes = bytes; stagedCompositionBytes += bytes; return true;
          }, refund,
          install: compositionInstallerFor(bridge), release: releaseNative,
        });
        if (!native) return null;
        try {
          const witnesses = native.layers.map(item => compositor.captureLayerResourceWitness(item.layer.id, item.layer.sourceSize.w, item.layer.sourceSize.h));
          if (witnesses.some(witness => !witness) || !current() || !generalImageSignalIsLive(input.signal)
            || native.step.base === 'CURRENT' && !input.base?.isCurrent()) throw new Error('native-stage-stale');
          const nativeBaseKey = bindingCanonicalRegionKeys.get(input.binding) ?? null;
          let nativeBaseRegion: CanonicalApprovedRegion | null = null;
          let nativeBaseOrigin: GeneralImageAreaOrigin | null = null;
          if (nativeBaseKey !== null) {
            const baseStored = canonicalRegionStore.get(nativeBaseKey) ?? null;
            if (!baseStored || baseStored.documentId !== target.id || baseStored.region.width !== target.width || baseStored.region.height !== target.height || !(await verifyCanonicalApprovedRegion(baseStored.region))) {
              throw new Error('native-stage-mask-invalid');
            }
            nativeBaseRegion = baseStored.region;
            nativeBaseOrigin = baseStored.origin;
          }
          let nativeCanonicalRegion: CanonicalApprovedRegion | null = null;
          let nativeCanonicalRegionKey: string | null = null;
          let nativeWholePhotoScope: GeneralImageWholePhotoFlag | null = null;
          if (input.canonicalRegionKey !== undefined) {
            if (typeof input.canonicalRegionKey !== 'string' || input.canonicalRegionKey.length === 0) throw new Error('native-stage-mask-invalid');
            const stored = canonicalRegionStore.get(input.canonicalRegionKey) ?? null;
            if (!stored || stored.documentId !== target.id || stored.region.width !== target.width || stored.region.height !== target.height || !(await verifyCanonicalApprovedRegion(stored.region))) {
              throw new Error('native-stage-mask-invalid');
            }
            if (nativeBaseRegion !== null) {
              for (let i = 0; i < stored.region.alpha8.length; i += 1) {
                if (stored.region.alpha8[i]! > 0 && nativeBaseRegion.alpha8[i]! === 0) throw new Error('native-stage-mask-invalid');
              }
            }
            nativeCanonicalRegion = stored.region;
            nativeCanonicalRegionKey = input.canonicalRegionKey;
            if (input.protectionMask !== null) {
              const decodedMask = decodeGeneralImagePixels(input.protectionMask);
              if (!decodedMask || input.protectionMask.width !== target.width || input.protectionMask.height !== target.height) {
                throw new Error('native-stage-mask-invalid');
              }
              const intersected = await intersectCanonicalApprovedRegion(nativeCanonicalRegion, decodedMask);
              if (intersected.sha256 !== nativeCanonicalRegion.sha256) {
                nativeCanonicalRegion = intersected;
                const intersectedOrigin: GeneralImageAreaOrigin = stored.origin === 'person' && resolveGeneralImageAreaOrigin(input.areaOrigin) === 'person' ? 'person' : 'engine';
                nativeCanonicalRegionKey = storeCanonicalRegion(target.id, intersected, intersectedOrigin);
              }
            }
          } else if (input.areaEdit === true) {
            throw new Error('native-stage-mask-invalid');
          } else {
            if (input.protectionMask !== null) {
              const decodedMask = decodeGeneralImagePixels(input.protectionMask);
              if (!decodedMask || input.protectionMask.width !== target.width || input.protectionMask.height !== target.height) {
                throw new Error('native-stage-mask-invalid');
              }
              nativeCanonicalRegion = await createCanonicalApprovedRegion(decodedMask, target.width, target.height);
            }
            let usedEngineRegionForNative = false;
            if (input.step.base === 'ORIGINAL' && input.regions.length > 0) {
              const unionAlpha = new Uint8Array(target.width * target.height);
              for (const region of input.regions) {
                const rawAlpha = decodeGeneralImageBytes(region.alpha8Base64, target.width * target.height);
                if (!rawAlpha || region.width !== target.width || region.height !== target.height) {
                  throw new Error('native-stage-mask-invalid');
                }
                for (let i = 0; i < unionAlpha.length; i += 1) {
                  if (rawAlpha[i]! > 0) unionAlpha[i] = 255;
                }
              }
              const regionCanonical = await createCanonicalApprovedRegion(unionAlpha, target.width, target.height);
              nativeCanonicalRegion = nativeCanonicalRegion !== null
                ? await intersectCanonicalApprovedRegion(nativeCanonicalRegion, regionCanonical.alpha8)
                : regionCanonical;
              usedEngineRegionForNative = true;
            } else if (input.step.base === 'CURRENT' && input.base?.footprint) {
              const decodedFootprint = decodeGeneralImagePixels(input.base.footprint);
              if (!decodedFootprint || input.base.footprint.width !== target.width || input.base.footprint.height !== target.height) {
                throw new Error('native-stage-mask-invalid');
              }
              const footprintCanonical = await createCanonicalApprovedRegion(decodedFootprint, target.width, target.height);
              nativeCanonicalRegion = nativeCanonicalRegion !== null
                ? await intersectCanonicalApprovedRegion(nativeCanonicalRegion, footprintCanonical.alpha8)
                : footprintCanonical;
              usedEngineRegionForNative = true;
            }
            if (nativeBaseRegion !== null) {
              nativeCanonicalRegion = nativeCanonicalRegion !== null
                ? await intersectCanonicalApprovedRegion(nativeBaseRegion, nativeCanonicalRegion.alpha8)
                : nativeBaseRegion;
            }
            if (nativeCanonicalRegion !== null) {
              const nativeOrigin: GeneralImageAreaOrigin = !usedEngineRegionForNative
                && (nativeBaseOrigin === null || nativeBaseOrigin === 'person')
                && (input.protectionMask !== null ? resolveGeneralImageAreaOrigin(input.areaOrigin) === 'person' : nativeBaseOrigin === 'person')
                ? 'person'
                : 'engine';
              nativeCanonicalRegionKey = storeCanonicalRegion(target.id, nativeCanonicalRegion, nativeOrigin);
              if (isGeneralImageWholePhotoFlag(input.wholePhotoScope)) nativeWholePhotoScope = input.wholePhotoScope;
            } else if (isGeneralImageWholePhotoFlag(input.wholePhotoScope)) {
              nativeWholePhotoScope = input.wholePhotoScope;
            } else {
              throw new Error('native-stage-scope-missing');
            }
          }
          const stagedId = `general-image-native-step-${nextStagedComposition++}`;
          stagedCompositions.set(stagedId, Object.freeze({
            ...native,
            binding: input.binding,
            capture,
            compositor,
            bridge,
            plan: null,
            witnesses: witnesses as readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[],
            areaEdit: nativeCanonicalRegionKey !== null,
            canonicalRegionKey: nativeCanonicalRegionKey,
            wholePhotoScope: nativeWholePhotoScope,
          }));
          return Object.freeze({
            stagedId,
            pixels: native.pixels,
            step: native.step,
            canonicalRegionKey: nativeCanonicalRegionKey,
            ...(nativeWholePhotoScope ? { wholePhotoScope: nativeWholePhotoScope } : {}),
          });
        } catch { releaseNative(native.layers, native.prepared); refund(native.allocationBytes); return null; }
      }, { signal: input.signal }).catch(() => null);
    },
    deferComposition: async (stagedId: string, signal: AbortSignal): Promise<GeneralImageDeferredResource | null> => automationExecutionGate.runExclusive(async () => {
      const staged = stagedCompositions.get(stagedId);
      if (!staged || pendingReleases.has(stagedId) || !liveCapture(staged.binding)
        || !staged.witnesses.every(witness => staged.compositor.layerResourceWitnessMatches(witness))) return null;
      const { source, pixels, layers, plan, publicationForm, areaEdit, wholePhotoScope, allocationBytes } = staged;
      const native = staged.prepared !== undefined;
      const restoreRegion = staged.canonicalRegionKey === null ? null : await deferCanonicalRegion(staged.binding, staged.canonicalRegionKey);
      if (signal.aborted || !liveCapture(staged.binding) || (areaEdit && !restoreRegion)
        || !releaseStagedInsideGate(stagedId)) return null;
      // Retain the checked editable layers without keeping GPU resources or reusing a one-use native base attestation.
      const deferred = Object.freeze({ source, pixels, layers, plan, publicationForm, areaEdit, wholePhotoScope, allocationBytes, native, restoreRegion });
      return async (binding, resumeSignal) => deferredRestorers.get(binding)?.composition(deferred, binding, resumeSignal) ?? null;
    }, { signal }),
    publishComposition: async ({ stagedId, signal }: Parameters<NonNullable<GeneralImageCanvasPort['publishComposition']>>[0],
      mutation?: Parameters<NonNullable<GeneralImageCanvasPort['publishComposition']>>[1]): Promise<GeneralImagePublication> => {
      if (!generalImageSignalIsLive(signal)) { await releaseStagedComposition(stagedId).catch(() => undefined); return Object.freeze({ status: 'cancelled' as const }); }
      return automationExecutionGate.runExclusive(async () => {
        // Keep lands on its own schedule: a stroke in progress finishes first, and the checks below judge the photo as it then is.
        await liveRasterGestureSettled();
        const staged = stagedCompositions.get(stagedId);
        if (!staged) return Object.freeze({ status: 'stale' as const });
        if (pendingReleases.has(stagedId)) return Object.freeze({ status: 'stale' as const });
        if (!generalImageSignalIsLive(signal)) {
          releaseStagedInsideGate(stagedId);
          return Object.freeze({ status: 'cancelled' as const });
        }
        const current = useEditorStore.getState();
        const target = current.document;
        if (!target || current.resourceBridge !== staged.bridge || environment.compositor() !== staged.compositor
          || !sourceIsCurrent(staged.capture, current, staged.compositor, environment.generation())
          || !generalImageBindingMatches(staged.binding, target, environment.generation())
          || !staged.witnesses.every(witness => staged.compositor.layerResourceWitnessMatches(witness))) {
          releaseStagedInsideGate(stagedId);
          return Object.freeze({ status: 'stale' as const });
        }
        // Staged Keep looks up its canonical region key or whole-photo scope strictly from the stage record
        // (never from the caller) and goes through the same document-resolution verifier and commit boundary.
        const bindingKey = bindingCanonicalRegionKeys.get(staged.binding) ?? null;
        const requiresCanonicalRegion = staged.areaEdit || staged.canonicalRegionKey !== null || bindingKey !== null;
        let pixelLockVerdict: CanonicalRegionDocumentVerdict | undefined;
        let keepScope: VerifiedKeepScope;
        if (requiresCanonicalRegion) {
          const stageKey = staged.canonicalRegionKey;
          if (typeof stageKey !== 'string' || stageKey.length === 0) {
            releaseStagedInsideGate(stagedId);
            return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
          }
          const stored = canonicalRegionStore.get(stageKey) ?? null;
          if (
            !stored
            || stored.documentId !== target.id
            || stored.region.width !== target.width
            || stored.region.height !== target.height
            || !(await verifyCanonicalApprovedRegion(stored.region))
          ) {
            releaseStagedInsideGate(stagedId);
            return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
          }
          if (bindingKey !== null && stageKey !== bindingKey) {
            const baseStored = canonicalRegionStore.get(bindingKey) ?? null;
            if (
              !baseStored
              || baseStored.documentId !== target.id
              || baseStored.region.width !== target.width
              || baseStored.region.height !== target.height
              || !(await verifyCanonicalApprovedRegion(baseStored.region))
            ) {
              releaseStagedInsideGate(stagedId);
              return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
            }
            for (let i = 0; i < stored.region.alpha8.length; i += 1) {
              if (stored.region.alpha8[i]! > 0 && baseStored.region.alpha8[i]! === 0) {
                releaseStagedInsideGate(stagedId);
                return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
              }
            }
          }
          if (canonicalRegionRequiresWholePhotoGrant(stored) && !isGeneralImageWholePhotoFlag(staged.wholePhotoScope)) {
            releaseStagedInsideGate(stagedId);
            return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });
          }
          let beforeDoc: { width: number; height: number; data: Uint8Array };
          let afterDoc: { width: number; height: number; data: Uint8Array };
          try {
            beforeDoc = readPixelOnlyDocumentOutput('general-image-capture', target, (document) => staged.compositor.readCompositePixelsSrgb(document));
            afterDoc = readPixelOnlyDocumentOutput('general-image-capture', staged.document, (document) => staged.compositor.readCompositePixelsSrgb(document));
          } catch {
            releaseStagedInsideGate(stagedId);
            return Object.freeze({ status: 'failed' as const });
          }
          const verdict = verifyDocumentPixelsAgainstCanonicalRegion({
            beforeDocumentRgba: beforeDoc.data,
            afterDocumentRgba: afterDoc.data,
            canonicalRegion: stored.region,
          });
          if (!verdict.ok) {
            releaseStagedInsideGate(stagedId);
            return Object.freeze({ status: 'invalid' as const, reason: verdict.reason ?? PIXEL_LOCK_COPY.keepOutsideViolation });
          }
          pixelLockVerdict = verdict;
          keepScope = Object.freeze({
            kind: 'canonical-region' as const,
            canonicalRegionKey: stageKey,
            canonicalRegion: stored.region,
            verdict,
          });
        } else if (isGeneralImageWholePhotoFlag(staged.wholePhotoScope)) {
          keepScope = Object.freeze({
            kind: 'whole-photo' as const,
            wholePhotoScope: staged.wholePhotoScope,
          });
        } else {
          releaseStagedInsideGate(stagedId);
          return Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
        }
        const historyBefore = current.history;
        const retainedLayers = staged.layers, retainedBridge = staged.bridge, prepared = staged.prepared;
        const preparedCallbacks = prepared ? preparedNativeHistoryCallbacks(prepared, retainedBridge) : null;
        const redo = preparedCallbacks?.redo ?? (() => {
          const bridge = useEditorStore.getState().resourceBridge;
          if (!bridge || !installCompositionResources(bridge, retainedLayers)) throw new Error('Native composition resources could not be restored.');
        });
        const undo = preparedCallbacks?.undo ?? (() => {
          releaseCompositionResources(useEditorStore.getState().resourceBridge ?? retainedBridge, retainedLayers);
        });
        let attempted = false;
        try {
          prepared?.publishResources();
          attempted = true;
          const witness = commitKeepDocument({
            label: GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL,
            target,
            draft: staged.document,
            redo,
            undo,
            bytes: prepared?.retainedBytes ?? compositionLayerBytes(staged.layers),
            options: mutation ? { ...preparedCallbacks?.options, ...mutation } : preparedCallbacks?.options,
            scope: keepScope,
          });
          const published = useEditorStore.getState();
          const command = commandPublishedForWitness(witness);
          if (witness?.documentId === target.id && witness.revision === target.revision + 1
            && published.document?.id === target.id && published.document.revision === witness.revision
            && command !== null && command === commandPublishedForDocument(published.document)
            && published.history.undoStack.includes(command) && !historyBefore.undoStack.includes(command)
            && staged.layers.every(item => published.document?.layers.some(layer => layer.id === item.layer.id))
            && published.resourceBridge === staged.bridge && published.documentReplacementEpoch === current.documentReplacementEpoch
            && environment.compositor() === staged.compositor && environment.generation() === staged.capture.generation
            && sourceResourcesMatch(staged.capture, target) && staged.witnesses.every(item => staged.compositor.layerResourceWitnessMatches(item))) {
            const commandTitle = historyTitleForGeneralImageKeep(staged.plan?.name, GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL);
            if (commandTitle) setHistoryCommandTitle(command, commandTitle);
            const sourceKey = sourceKeyFor(published, staged.compositor, environment.generation());
            if (prepared && !prepared.transferToHistory()) nativeOrphans.set(prepared, { cleanup: () => prepared.releasePreview(), bytes: staged.allocationBytes });
            const heldCleanup = prepared && nativeOrphans.has(prepared);
            forgetStagedComposition(stagedId);
            if (heldCleanup) stagedCompositionBytes += staged.allocationBytes;
            if (!sourceKey) return Object.freeze({ status: 'uncertain' as const });
            return Object.freeze({
              status: 'published' as const,
              historyEntryId: `general-image-composition-${stagedId}`,
              layerId: staged.layers[staged.layers.length - 1]!.layer.id,
              form: staged.publicationForm ?? (staged.plan?.kind === 'layer-transform' ? 'replacement' as const : 'overlay' as const),
              binding: staged.binding,
              sourceKey,
              ...(pixelLockVerdict ? { pixelLockVerdict } : {}),
            });
          }
          if (published.document?.layers.some(layer => staged.layers.some(item => item.layer.id === layer.id)) || (command !== null && published.history.undoStack.includes(command))) {
            if (prepared && !prepared.transferToHistory()) nativeOrphans.set(prepared, { cleanup: () => prepared.releasePreview(), bytes: staged.allocationBytes });
            const heldCleanup = prepared && nativeOrphans.has(prepared);
            forgetStagedComposition(stagedId);
            if (heldCleanup) stagedCompositionBytes += staged.allocationBytes;
            return Object.freeze({ status: 'uncertain' as const });
          }
        } catch {
          const live = useEditorStore.getState();
          if (attempted || prepared && !prepared.verifyBefore() || live.document?.layers.some(layer => staged.layers.some(item => item.layer.id === layer.id))) {
            if (prepared && !prepared.transferToHistory()) nativeOrphans.set(prepared, { cleanup: () => prepared.releasePreview(), bytes: staged.allocationBytes });
            const heldCleanup = prepared && nativeOrphans.has(prepared);
            forgetStagedComposition(stagedId);
            if (heldCleanup) stagedCompositionBytes += staged.allocationBytes;
            return Object.freeze({ status: 'uncertain' as const });
          }
        }
        releaseStagedInsideGate(stagedId);
        return Object.freeze({ status: 'failed' as const });
      }, { signal }).catch(() => {
        if (signal.aborted) {
          // Waiting cancellation never enters the gate. Queue resource release
          // after its inert slot so it cannot race the current owner.
          void releaseStagedComposition(stagedId).catch(() => undefined);
          return Object.freeze({ status: 'cancelled' as const });
        }
        return Object.freeze({ status: 'unavailable' as const });
      });
    },
    releaseComposition: async (stagedId: string): Promise<void> => {
      await releaseStagedComposition(stagedId);
    },
  });
}
