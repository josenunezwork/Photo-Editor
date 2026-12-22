import { compositeProductPreviewCrop, getCompositeProductPreview, projectCompositePreviewMask, restoreCompositeProduct, type CompositeProductInterior } from '@/lib/automation/generalImage/compositeProductProtection';
import { compositeAreaEditPatch, type AreaEditCropPlan, type AreaEditRect } from '@/lib/automation/generalImage/areaEdit';
import type { CanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { decodeGeneralImagePixels, isValidGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels, GeneralImagePublicationForm, GeneralImageSourceBinding } from '@/lib/automation/generalImage/types';
import { downsampleWholePhotoRgba, renderScaledPreviewWithPlan, type WholePhotoScalePlan } from '@/lib/automation/generalImage/wholePhotoScale';
import type { PrecomputedWorkingChangePlan } from '@/lib/automation/generalImage/wholePhotoScaleWorkerClient';
import { generalImagePixelsAreAdmissible } from './generalImageCanvasSafety';

// The live preview of a result before Keep, and the capture records it shares with the canvas host. The engine panel
// draws through this file as soon as it opens; it must never import the host, which brings the whole Keep, native-stage
// and layer-program graph with it.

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

export const MAX_SCALED_PREVIEW_EDGE = 1600;
export const areaCaptures = new WeakMap<GeneralImageSourceBinding, AreaCaptureRecord>();
export const scaledCaptures = new WeakMap<GeneralImageSourceBinding, ScaledCaptureRecord>();
export const scaledChangePlans = new WeakMap<GeneralImageSourceBinding, CachedScaledChangePlan>();

let currentKeepProgress: number | null = null;
const keepProgressListeners = new Set<(fraction: number | null) => void>();

export function emitKeepProgress(fraction: number | null): void {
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

export function yieldCanvasHostSlice(): Promise<void> {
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

export async function denseAreaCandidateBytesAsync(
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

export function sameRgbaBytesFast(a: Uint8Array, b: Uint8Array): boolean {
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
