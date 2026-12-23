import { flattenProviderAlpha } from './providerAlpha';
import { assertSourceFrame } from './paidCarrierFrameCheck';
import { archivePaidProviderInputs, archivePaidProviderResponse } from './paidResponseArchive';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS, OPENAI_REFERENCE_IMAGE_EXECUTION_REVISION, parseGeneralImageApprovedReferenceDigests, parseGeneralImageApprovedReferences } from '@/lib/automation/generalImage/approvedReferences';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, generalImageByteLength } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageImageReceipt, GeneralImagePartialPreviewListener, GeneralImageServiceRequest, GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { runWorkerRaster } from './computePool';
import { cropGeminiFocusWindow, geminiFocusWindowMeasurements, mapGeminiFullFrame, planGeminiFocusWindow, prepareGeminiFullFrame, registerGeminiCarrierFrame, type GeminiFocusWindow } from './geminiFrameMapping';
import { pasteZoneFacts, sentPasteZone } from './pasteZonePlanes';
import { capPaidCarrierMeasurements, composePaidCarrierResult, pasteBackArea, softZonePastePlane } from './composePaidCarrierResult';
import { detectPaidPatchKind, isPaidPatchKind, openAIPaidPatchPrompt, paidPatchPrompt, PaidPatchSubjectError } from './paidPatchPrompt';
import { requestTargetRects } from './targetBoxes';
import { openAIImageActualCost, openAIImageCostBound, openAIImageInputTokenBound, openAIImagePricingBasis, openAIImageTextTokenEstimate, openAIImageUsage, OPENAI_IMAGE_MODELS } from './imagePrices';
import { ImageServiceFailure, imageFailureForStatus, markImageQuotaRefusal } from './imageServiceFailure';
import type { GeneralImageImageService } from './mixedBackend';
import { boundedOpenAIJson } from './openAIResponseBody';
import { attachAdapterBatchSettlementEvidence, attachAdapterSettlementEvidence, splitQuoteMicros, type AdapterSettlementEvidence } from './paidImageCall';
import { auditsImageEscalation, IMAGE_ESCALATION_RECIPIENTS, recordImageEscalation } from './imageEscalationReceipt';
import { reportImageDispatchSize, reportImageUploadStarting } from './imageDispatchSize';
import { admitImageRequest } from './postedImageRequests';

const OPENAI_IMAGES_EDITS_ENDPOINT = IMAGE_ESCALATION_RECIPIENTS.openai;
export const OPENAI_IMAGE_EXECUTION_REVISION = 'openai-image-png-v5' as const;
const MAX_IMAGE_PROVIDER_RESPONSE_BYTES = GENERAL_IMAGE_MAX_WIRE_BYTES;
const OPENAI_PARTIAL_IMAGE_COUNT = 2;
const OPENAI_MASK_MAX_BYTES = 4_000_000;
const OPENAI_PARTIAL_STREAM_MIN_CEILING_MICROS = 220_000;
const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const OPENAI_IMAGE_MAX_WIDTH = 3840;
const OPENAI_IMAGE_MAX_HEIGHT = 2160;
const OPENAI_MODERATION_CODES = new Set(['moderation_blocked', 'content_policy_violation', 'safety_violations']);
const OPENAI_BILLING_CODES = new Set(['credit_balance_exhausted', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded']);

function validString(value: unknown, maximum: number, minimum = 0): value is string {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

function finiteInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function providerPngBytes(value: string, expectedWidth: number, expectedHeight: number): Uint8Array | null {
  if (value.length === 0 || value.length > MAX_IMAGE_PROVIDER_RESPONSE_BYTES || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || bytes.byteLength < 33 || !PNG_SIGNATURE.every((part, index) => bytes[index] === part)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  return view.getUint32(16, false) === expectedWidth && view.getUint32(20, false) === expectedHeight ? bytes : null;
}

function pngBlob(width: number, height: number, rgba: Uint8Array): Blob {
  if (generalImageByteLength(width, height) !== rgba.byteLength) throw new Error('Image pixels did not match their declared dimensions.');
  const png = encodeRgba8Png({ width, height, data: rgba });
  const bytes = new ArrayBuffer(png.byteLength);
  new Uint8Array(bytes).set(png);
  return new Blob([bytes], { type: 'image/png' });
}

function appendApprovedReferences(form: FormData, request: GeneralImageServiceRequest): readonly Readonly<{ width: number; height: number }>[] {
  const invalid = () => new ImageServiceFailure('input', 'notSent', 'Approved reference sharing is not admitted on this image request.');
  if (request.approvedReference !== undefined && request.approvedReferences !== undefined) throw invalid();
  const references = request.approvedReferences !== undefined
    ? parseGeneralImageApprovedReferences(request.approvedReferences)
    : request.approvedReference !== undefined
      ? parseGeneralImageApprovedReferences([request.approvedReference])
      : [];
  if (references === null) throw invalid();
  const digests = request.approvedReferenceDigests === undefined
    ? undefined
    : parseGeneralImageApprovedReferenceDigests(request.approvedReferenceDigests, references);
  if (digests === null) throw invalid();

  let totalPngBytes = 0;
  const sizes = references.map(({ asset, purpose, pixelSha256 }, index) => {
    const pixels = decodeGeneralImagePixels(asset);
    if (!pixels) throw invalid();
    try {
      const actualDigest = createHash('sha256').update(pixels).digest('hex');
      if ((pixelSha256 !== undefined && actualDigest !== pixelSha256) || (digests !== undefined && actualDigest !== digests[index])) throw invalid();
      const png = pngBlob(asset.width, asset.height, pixels);
      totalPngBytes += png.size;
      if (totalPngBytes > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPngBytes) throw invalid();
      form.append('image[]', png, `reference-${index + 1}.png`);
      form.set('prompt', `${String(form.get('prompt'))}\nImage ${index + 2} is a read-only reference for this purpose only: ${purpose}`);
      return { width: asset.width, height: asset.height };
    } finally {
      pixels.fill(0);
    }
  });
  return sizes;
}

function isModerationError(error: unknown): boolean {
  return isRecord(error) && typeof error.code === 'string' && OPENAI_MODERATION_CODES.has(error.code);
}

interface ImageEditGeometry { readonly height: number; readonly width: number; readonly x: number; readonly y: number }

/** Small sources use a documented standard canvas and retain their original pixel scale. */
function imageEditGeometry(width: number, height: number): ImageEditGeometry | null {
  let paddedWidth = Math.max(1024, Math.ceil(width / 16) * 16);
  let paddedHeight = Math.max(1024, Math.ceil(height / 16) * 16);
  if (paddedWidth / paddedHeight < 1 / 3) paddedWidth = Math.ceil(paddedHeight / 3 / 16) * 16;
  if (paddedWidth / paddedHeight > 3) paddedHeight = Math.ceil(paddedWidth / 3 / 16) * 16;
  if (paddedWidth > OPENAI_IMAGE_MAX_WIDTH || paddedHeight > OPENAI_IMAGE_MAX_HEIGHT || generalImageByteLength(paddedWidth, paddedHeight) === null) return null;
  return { width: paddedWidth, height: paddedHeight, x: Math.floor((paddedWidth - width) / 2), y: Math.floor((paddedHeight - height) / 2) };
}

function paddedPixels(pixels: Uint8Array, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  if (geometry.width === sourceWidth && geometry.height === sourceHeight && geometry.x === 0 && geometry.y === 0) {
    return pixels;
  }
  const padded = new Uint8Array(geometry.width * geometry.height * 4);
  // Edge extension avoids teaching the model that a transparency checker is part of the photograph.
  for (let row = 0; row < geometry.height; row += 1) {
    const y = Math.max(0, Math.min(sourceHeight - 1, row - geometry.y));
    const start = y * sourceWidth * 4, target = row * geometry.width * 4;
    padded.set(pixels.subarray(start, start + sourceWidth * 4), target + geometry.x * 4);
    for (let x = 0; x < geometry.x; x++) for (let channel = 0; channel < 4; channel++) padded[target + x * 4 + channel] = pixels[start + channel]!;
    for (let x = geometry.x + sourceWidth; x < geometry.width; x++) for (let channel = 0; channel < 4; channel++) padded[target + x * 4 + channel] = pixels[start + (sourceWidth - 1) * 4 + channel]!;
  }
  return padded;
}

const OPENAI_FOCUS_CARRIERS: readonly Readonly<{ width: number; height: number }>[] = Object.freeze([
  { width: 1024, height: 1024 },
  { width: 1536, height: 1024 },
  { width: 1024, height: 1536 },
]);

/** Uses the smallest native-resolution carrier for a crop-only request. */
export function planOpenAIFocusWindow(
  localMask: Uint8Array | null,
  sourceWidth: number,
  sourceHeight: number,
  fullGeometry: Readonly<{ width: number; height: number }>,
  cropOnly = false,
): GeminiFocusWindow | null {
  if (!localMask) return null;
  let best: { focus: GeminiFocusWindow; scale: number } | null = null;
  for (const carrier of OPENAI_FOCUS_CARRIERS) {
    const focus = planGeminiFocusWindow(localMask, sourceWidth, sourceHeight, carrier.width, carrier.height, fullGeometry, cropOnly);
    if (!focus) continue;
    if (cropOnly) return focus;
    const scale = Math.min(focus.mapping.scaleX, focus.mapping.scaleY);
    if (!best || scale > best.scale + 1e-6 || (Math.abs(scale - best.scale) <= 1e-6 && carrier.width * carrier.height < best.focus.mapping.carrierWidth * best.focus.mapping.carrierHeight)) {
      best = { focus, scale };
    }
  }
  return best ? best.focus : null;
}

/** Nearest-neighbor advisory mask for an OpenAI focus crop (alpha 0 = editable, alpha 255 = protected). */
function externalFocusMask(windowMask: Uint8Array, window: GeminiFocusWindow): Uint8Array {
  const { sourceWidth, sourceHeight, carrierWidth, carrierHeight } = window.mapping;
  const external = new Uint8Array(carrierWidth * carrierHeight * 4);
  external.fill(255);
  for (let y = 0; y < carrierHeight; y++) for (let x = 0; x < carrierWidth; x++) {
    const sx = Math.min(sourceWidth - 1, Math.floor((x + 0.5) * sourceWidth / carrierWidth));
    const sy = Math.min(sourceHeight - 1, Math.floor((y + 0.5) * sourceHeight / carrierHeight));
    external[(y * carrierWidth + x) * 4 + 3] = windowMask[(sy * sourceWidth + sx) * 4 + 3] === 0 ? 255 : 0;
  }
  return external;
}

/** Local masks use nonzero alpha as editable support; GPT Image uses alpha zero as editable support. */
function externalMask(localMask: Uint8Array, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  const external = new Uint8Array(geometry.width * geometry.height * 4);
  external.fill(255);
  for (let row = 0; row < sourceHeight; row += 1) for (let column = 0; column < sourceWidth; column += 1) {
    const offset = (row * sourceWidth + column) * 4;
    external[((row + geometry.y) * geometry.width + column + geometry.x) * 4 + 3] = localMask[offset + 3] === 0 ? 255 : 0;
  }
  return external;
}

export function cropAndRestore(candidate: Uint8Array, source: Uint8Array, localMask: Uint8Array | null, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  assertSourceFrame(candidate, source, sourceWidth, sourceHeight, geometry);
  const result = new Uint8Array(source.byteLength);
  for (let row = 0; row < sourceHeight; row += 1) {
    for (let column = 0; column < sourceWidth; column += 1) {
      const sourceOffset = (row * sourceWidth + column) * 4;
      const candidateOffset = ((row + geometry.y) * geometry.width + column + geometry.x) * 4;
      const editable = localMask === null || localMask[sourceOffset + 3] !== 0;
      for (let channel = 0; channel < 3; channel++) result[sourceOffset + channel] = editable ? candidate[candidateOffset + channel]! : source[sourceOffset + channel]!;
      result[sourceOffset + 3] = source[sourceOffset + 3]!;
    }
  }
  return result;
}

export interface GeneralImageImageServiceConfiguration {
  readonly maxCostMicrosPerCall: number;
  readonly model?: string;
}

export function createOpenAIImageService(options: GeneralImageImageServiceConfiguration & Readonly<{
  apiKey: string;
  fetcher?: typeof fetch;
  allowApprovedReferences?: boolean;
  requestTimeoutMs?: number;
}>): GeneralImageImageService {
  const key = options.apiKey.trim();
  const fetcher = options.fetcher ?? fetch;
  const model = options.model?.trim() || OPENAI_IMAGE_MODELS[0]!;
  const descriptor = Object.freeze({
    provider: 'openai',
    model,
    executionRevision: options.allowApprovedReferences ? OPENAI_REFERENCE_IMAGE_EXECUTION_REVISION : OPENAI_IMAGE_EXECUTION_REVISION,
    maxCostMicrosPerCall: options.maxCostMicrosPerCall,
  });
  const available = key.length > 0 && finiteInteger(options.maxCostMicrosPerCall, 1, Number.MAX_SAFE_INTEGER);
  const overCapTasks = new Set<string>();

  async function editImages(request: GeneralImageServiceRequest, count: 1 | 3, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<readonly GeneralImageServiceResult[]> {
    if (!available) throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.');
    if (!options.allowApprovedReferences && (request.approvedReference !== undefined || request.approvedReferences !== undefined || request.approvedReferenceDigests !== undefined)) {
      throw new ImageServiceFailure('input', 'notSent', 'Approved reference sharing is not admitted on this image service.');
    }
    if (request.samePhotoReference !== undefined) {
      throw new ImageServiceFailure('input', 'notSent', 'Same-photo reference is not admitted on this image service.', undefined, 'invalid-input');
    }
    if (overCapTasks.has(request.taskId)) throw new ImageServiceFailure('billing', 'notSent', 'The provider charged more than your cap. Further paid images are stopped for this run.', undefined, 'allowance-insufficient');
    if ((request.quality !== undefined && (request.mask === null || request.quality !== 'low' && request.quality !== 'high'))
      || (request.cropOnly !== undefined && (request.cropOnly !== true || request.mask === null
        || request.reference !== undefined || request.approvedReference !== undefined
        || request.approvedReferences !== undefined || request.approvedReferenceDigests !== undefined))
      || (request.patchKind !== undefined && !isPaidPatchKind(request.patchKind))) {
      throw new ImageServiceFailure('input', 'notSent', 'Crop scope or image quality is not admitted.', undefined, 'invalid-input');
    }
    const resolvedPatchKind = request.patchKind ?? detectPaidPatchKind(request.prompt);
    const configuredCap = options.maxCostMicrosPerCall;
    if (!finiteInteger(request.maxCostMicros, 1, Number.MAX_SAFE_INTEGER)) throw new ImageServiceFailure('input', 'notSent', 'The image service request cannot reserve its disclosed cost ceiling.');
    const { geometry, sourcePixels, localMask, focus, carrierWidth, carrierHeight, windowSource, windowMask, uploadSource, uploadMask, requestedQuality, streamPartials, form, referenceSizes, providerImageBytes } =
      await runWorkerRaster(signal, async () => {
        const geometry = imageEditGeometry(request.source.width, request.source.height);
        const sourcePixels = decodeGeneralImagePixels(request.source);
        const localMask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
        if (geometry === null || sourcePixels === null || (request.mask !== null && localMask === null)) throw new ImageServiceFailure('input', 'notSent', 'The image service cannot admit these source dimensions.', undefined, 'invalid-input');
        const focus = localMask !== null ? planOpenAIFocusWindow(localMask, request.source.width, request.source.height, geometry, request.cropOnly) : null;
        if (request.cropOnly && !focus) {
          throw new ImageServiceFailure('input', 'notSent', 'The edit cannot fit a crop at the provider’s resolution.', undefined, 'local-mask-required');
        }
        const carrierWidth = focus ? focus.mapping.carrierWidth : geometry.width;
        const carrierHeight = focus ? focus.mapping.carrierHeight : geometry.height;
        const windowSource = focus ? cropGeminiFocusWindow(sourcePixels, focus) : null;
        const windowMask = focus && localMask ? cropGeminiFocusWindow(localMask, focus) : null;
        const uploadSource = focus && windowSource ? prepareGeminiFullFrame(windowSource, focus.mapping) : paddedPixels(sourcePixels, request.source.width, request.source.height, geometry);
        const uploadMask = localMask === null ? null : focus && windowMask ? externalFocusMask(windowMask, focus) : externalMask(localMask, request.source.width, request.source.height, geometry);
        const requestedQuality = localMask === null ? 'auto' as const : request.quality ?? 'high' as const;
        // OpenAI /v1/images/edits SSE partial streaming applies to single-image calls; native n=3 requests use batch JSON.
        const streamPartials = count === 1 && Boolean(onPartial) && Math.min(configuredCap, request.maxCostMicros) >= OPENAI_PARTIAL_STREAM_MIN_CEILING_MICROS;
        const form = new FormData();
        form.set('model', model);
        form.set('prompt', request.cropOnly || resolvedPatchKind !== undefined
          ? openAIPaidPatchPrompt(paidPatchPrompt(request.prompt, {
              ...(resolvedPatchKind ? { kind: resolvedPatchKind } : {}),
              width: carrierWidth,
              height: carrierHeight,
            }))
          : focus
          ? `This image is a magnified crop of a larger photo that continues past every edge. Keep exact framing, object positions, scale and perspective; do not invent new framing, borders, edges, transparency grid, letterbox or inset. Do not zoom, crop, rotate, or reframe. Apply this edit: ${request.prompt}`
          : `The photo occupies x=${geometry.x}, y=${geometry.y}, width=${request.source.width}, height=${request.source.height} in this edge-extended canvas. Keep that exact frame and every object position. Return a full-bleed photograph, never a border, transparency grid, letterbox or inset. Do not zoom, crop, rotate, or reframe. Apply this edit: ${request.prompt}`);
        form.set('n', String(count));
        form.set('output_format', 'png');
        form.set('background', 'opaque');
        form.set('size', carrierWidth + 'x' + carrierHeight);
        if (requestedQuality !== 'auto') form.set('quality', requestedQuality);
        if (streamPartials) {
          form.set('stream', 'true');
          form.set('partial_images', String(OPENAI_PARTIAL_IMAGE_COUNT));
        }
        form.append('image[]', pngBlob(carrierWidth, carrierHeight, uploadSource), 'source.png');
        if (uploadMask !== null) {
          const png = pngBlob(carrierWidth, carrierHeight, uploadMask);
          if (png.size >= OPENAI_MASK_MAX_BYTES) throw new ImageServiceFailure('input', 'notSent', 'The image service mask exceeds the provider size limit.', undefined, 'invalid-input');
          form.set('mask', png, 'mask.png');
        }
        // The Images API applies the mask to the first image, so append references after the source.
        const referenceSizes = appendApprovedReferences(form, request);
        const providerImageBytes = [...form.getAll('image[]'), form.get('mask')]
          .reduce<number>((total, entry) => total + (entry instanceof Blob ? entry.size : 0), 0);
        return { geometry, sourcePixels, localMask, focus, carrierWidth, carrierHeight, windowSource, windowMask, uploadSource, uploadMask, requestedQuality, streamPartials, form, referenceSizes, providerImageBytes };
      }).catch(error => {
        if (error instanceof PaidPatchSubjectError) throw new ImageServiceFailure('input', 'notSent', error.message, undefined, 'invalid-input');
        throw error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'notSent');
      });
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    const width = request.source.width;
    const height = request.source.height;
    const target = focus && windowSource && windowMask
      ? { source: windowSource, mask: windowMask, width: focus.width, height: focus.height }
      : { source: sourcePixels, mask: localMask, width, height };
    const compose = (candidate: Uint8Array) => {
      // Read only here, after the reply: the mask, crop, size and quote never depend on where the reply may be written.
      const pasteZone = sentPasteZone(request.pasteZone, focus);
      const softZoneRgba = !pasteZone && request.softZone?.width === width && request.softZone.height === height ? decodeGeneralImagePixels(request.softZone) : null;
      const paste = pasteBackArea({ mask: localMask, target, focus, width },
        pasteZone ? pasteZone.paste : softZoneRgba && softZonePastePlane(focus ? cropGeminiFocusWindow(softZoneRgba, focus) : softZoneRgba));
      const providerAlphaPixels = flattenProviderAlpha(candidate, uploadSource);
      if (!focus) assertSourceFrame(candidate, sourcePixels, width, height, geometry);
      const mapping = focus?.mapping ?? null;
      const transported = mapping ? prepareGeminiFullFrame(target.source, mapping) : null;
      const registrationReference = transported && mapping ? mapGeminiFullFrame(transported, mapping) : null;
      try {
        if (request.cropOnly && transported) assertSourceFrame(candidate, transported, carrierWidth, carrierHeight, { width: carrierWidth, x: 0, y: 0 });
        const registration = target.mask !== null ? registerGeminiCarrierFrame({
          candidate, candidateWidth: carrierWidth, candidateHeight: carrierHeight,
          reference: registrationReference ?? target.source, mask: target.mask,
          targetWidth: target.width, targetHeight: target.height, mapping,
          padX: geometry.x, padY: geometry.y, requireFarAgreement: request.cropOnly,
        }) : null;
        const frame = registration?.pixels ?? cropAndRestore(candidate, sourcePixels, null, width, height, geometry);
        const composed = composePaidCarrierResult({
          frame, source: sourcePixels, mask: paste.mask, width, height, target: paste.target, focus,
          fullFrame: true, gateMode: 'report', targetRects: requestTargetRects(request), prompt: request.prompt, ...(resolvedPatchKind ? { patchKind: resolvedPatchKind } : {}), regionalPatch: request.cropOnly,
          registrationReference, carrierRegistration: registration,
          ...(pasteZone ? { follow: pasteZone.follow } : {}),
          checkpoint: () => signal.throwIfAborted(),
        });
        return { ...composed, providerAlphaPixels };
      } finally {
        transported?.fill(0);
        registrationReference?.fill(0);
        candidate.fill(0);
      }
    };
    const carrierBox = { width: carrierWidth, height: carrierHeight };
    const prompt = String(form.get('prompt'));
    const imageSizes = [carrierBox, ...(uploadMask === null ? [] : [carrierBox]), ...referenceSizes];
    const inputTokens = openAIImageInputTokenBound({ model, prompt, images: imageSizes });
    if (inputTokens === null) throw new ImageServiceFailure('input', 'notSent', 'This image model has no reviewed image-input pre-check. No image was sent and no generation was charged.', undefined, 'price-unavailable');
    const totalBound = openAIImageCostBound({ model, width: carrierWidth, height: carrierHeight, quality: requestedQuality, count, inputTokens, partialImages: streamPartials ? OPENAI_PARTIAL_IMAGE_COUNT : 0, textInputTokens: openAIImageTextTokenEstimate(prompt) });
    if (totalBound === null) throw new ImageServiceFailure('input', 'notSent', 'This image model or request has no reviewed price bound.', undefined, 'price-unavailable');
    const disclosure = {
      scope: focus ? 'crop' as const : 'full-frame' as const,
      ...(focus ? { cropRect: { x: focus.x, y: focus.y, width: focus.width, height: focus.height } } : {}),
      referenceCount: referenceSizes.length,
      outboundBytes: [...form.values()].reduce((sum, entry) => sum + (typeof entry === 'string' ? Buffer.byteLength(entry) : entry.size), 0),
    };
    const pricingBasis = openAIImagePricingBasis(model);
    const reservedMicros = Math.min(configuredCap, request.maxCostMicros);
    if (Math.ceil(totalBound / count) > reservedMicros) throw new ImageServiceFailure('billing', 'notSent', `This image request needs at least ${String(Math.ceil(totalBound / count))} micro-dollars per image (${String(totalBound)} total); the remaining per-image allowance is ${String(Math.min(configuredCap, request.maxCostMicros))}.`, undefined, 'allowance-insufficient');
    // The input price pre-check uses a heuristic. Keep the admitted ceiling if the direct API omits valid usage.
    const quotes = splitQuoteMicros(options.allowApprovedReferences && !request.cropOnly ? reservedMicros * count : totalBound, count);
    let usage: ReturnType<typeof openAIImageUsage> = null;
    let actual: number | null = null;
    let invalidUsage = false;
    let receipts: readonly GeneralImageImageReceipt[] = quotes.map(quote => ({ chargedMicros: quote, costStatus: 'upper-bound', reservedMicros, disclosure }));
    const buildEvidences = (noImage = false): readonly AdapterSettlementEvidence[] =>
      quotes.map((quoteMicros, ordinal) => ({
        quoteMicros,
        ...(actual !== null && usage !== null
          ? {
              ...(pricingBasis ? { pricingBasis } : {}),
              reportedUsage: {
                chargedMicros: Math.floor(actual / count) + (ordinal < actual % count ? 1 : 0),
                costStatus: 'actual' as const,
                usage,
              },
            }
          : { invalidUsageFlag: invalidUsage, ...(noImage ? { noChargeReported: true } : {}) }),
      }));
    const noChargeReceipt = (): GeneralImageImageReceipt =>
      ({ chargedMicros: 0, costStatus: 'reported', usageStatus: 'no-charge-reported', reservedMicros, disclosure });
    const receiveUsage = (value: unknown, partialImages: number, failed = false): void => {
      const sawUsage = value !== undefined;
      usage = openAIImageUsage(value, failed ? undefined : { width: carrierWidth, height: carrierHeight, count, partialImages, model });
      actual = usage ? openAIImageActualCost(model, usage) : null;
      invalidUsage = sawUsage && actual === null;
      if (actual !== null && actual > reservedMicros * count) overCapTasks.add(request.taskId);
      receipts = quotes.map((quote, ordinal) => ({
        chargedMicros: actual === null ? quote : Math.floor(actual / count) + (ordinal < actual % count ? 1 : 0),
        costStatus: actual === null ? 'upper-bound' : 'actual',
        reservedMicros,
        disclosure,
        ...(actual !== null && usage ? { usage, ...(pricingBasis ? { pricingBasis } : {}) } : {}),
      }));
    };
    // Give the edit socket's disconnect a turn before starting a billable POST after synchronous raster work.
    await setImmediate();
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    const markPosted = await admitImageRequest(OPENAI_IMAGES_EDITS_ENDPOINT, form);
    const headers: Record<string, string> = { Authorization: 'Bearer ' + key };
    let body: FormData | Blob = form;
    if (auditsImageEscalation()) {
      // Serialize once so the receipt counts the same multipart bytes and boundary fetch will use.
      const encoded = new Request(OPENAI_IMAGES_EDITS_ENDPOINT, { method: 'POST', body: form });
      try { body = await encoded.blob(); }
      catch { throw new ImageServiceFailure('input', 'notSent'); }
      headers['Content-Type'] = body.type;
      reportImageDispatchSize(carrierWidth, carrierHeight);
      await recordImageEscalation({
        recipient: OPENAI_IMAGES_EDITS_ENDPOINT, model, executionRevision: descriptor.executionRevision, requestBytes: body.size,
        crop: focus ? { x: focus.x, y: focus.y, width: focus.width, height: focus.height }
          : { x: 0, y: 0, width: request.source.width, height: request.source.height },
        quotedMicros: quotes.reduce((total, quote) => total + quote, 0),
      }, signal);
    }
    try { await archivePaidProviderInputs(form); }
    catch { throw new ImageServiceFailure('input', 'notSent', 'The evaluator could not archive the image input.'); }
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    markPosted();
    reportImageUploadStarting();
    const upstreamAbort = new AbortController();
    const upstreamTimer = setTimeout(() => upstreamAbort.abort(), Math.min(options.requestTimeoutMs ?? 300_000, request.cropOnly ? 90_000 : Infinity));
    upstreamTimer.unref?.();
    let response: Response;
    try { response = await fetcher(OPENAI_IMAGES_EDITS_ENDPOINT, { method: 'POST', redirect: 'error', signal: upstreamAbort.signal, headers, body }); }
    catch { clearTimeout(upstreamTimer); throw new ImageServiceFailure('unknown', 'unknown'); }
    if (!response.ok) {
      let errPayload: unknown = null;
      try { errPayload = await boundedOpenAIJson(response, 2 * 1024 * 1024); } catch { errPayload = null; }
      finally { clearTimeout(upstreamTimer); }
      const error = isRecord(errPayload) && isRecord(errPayload.error) ? errPayload.error : null;
      const rawErrUsage = isRecord(errPayload) ? errPayload.usage ?? error?.usage : undefined;
      if (rawErrUsage !== undefined) receiveUsage(rawErrUsage, 0, true);
      const baseFailure = imageFailureForStatus(response.status);
      const errorReceipts = actual === null ? quotes.map(noChargeReceipt) : receipts;
      const evidences = buildEvidences(true);
      const code = error?.code;
      const billingRefusal = response.status === 429 && typeof code === 'string' && OPENAI_BILLING_CODES.has(code);
      const quotaRefusal = response.status === 429 && !billingRefusal && (code === 'organization_usage_limit_exceeded' || code === 'insufficient_quota' || error?.type === 'insufficient_quota');
      const kind = billingRefusal ? 'billing' : [400, 403, 422].includes(response.status) && isModerationError(error) ? 'content' : baseFailure.kind;
      const reason = response.status === 429 && !billingRefusal && !quotaRefusal || response.status >= 500 ? 'upstream-temporary' : undefined;
      const failure = new ImageServiceFailure(kind, 'sent', baseFailure.message, undefined, reason, errorReceipts[0], errorReceipts);
      if (quotaRefusal) markImageQuotaRefusal(failure);
      attachAdapterSettlementEvidence(failure, evidences[0]!);
      attachAdapterBatchSettlementEvidence(failure, evidences);
      await archivePaidProviderResponse(errPayload).catch(() => undefined);
      throw failure;
    }
    let hasProviderImage = false;
    try {
      let rawImages: readonly (Uint8Array | null)[];
      const isEventStream = streamPartials && (response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream');
      if (isEventStream) {
        const reader = response.body?.getReader();
        if (!reader) throw new ImageServiceFailure('invalid', 'sent', 'The image service stream was unavailable.');
        const decoder = new TextDecoder('utf-8', { fatal: true });
        const maxStreamBytes = MAX_IMAGE_PROVIDER_RESPONSE_BYTES * (OPENAI_PARTIAL_IMAGE_COUNT + 2);
        let totalBytes = 0; let buffer = ''; let lastPartialIndex = -1; let completedB64: string | null = null;
        let previousChunkEndedWithCr = false;
        // OpenAI may emit fewer partials than requested. Charge observed frames even if the preview is discarded.
        const emittedPartials = new Set<number>();
        const appendChunk = (chunk: string): void => {
          if (!chunk) return;
          // A CR already ends the line. Swallow its paired LF even when the network splits them.
          const start = previousChunkEndedWithCr && chunk.startsWith('\n') ? 1 : 0;
          previousChunkEndedWithCr = chunk.endsWith('\r');
          buffer += chunk.slice(start).replace(/\r\n?/g, '\n');
        };
        const handleEventBlock = async (block: string): Promise<void> => {
          const dataLines = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart());
          const rawData = dataLines.join('\n').trim();
          if (!rawData || rawData === '[DONE]') return;
          if (rawData.length > MAX_IMAGE_PROVIDER_RESPONSE_BYTES * 2) throw new ImageServiceFailure('invalid', 'sent', 'The image service stream event exceeded the configured size limit.');
          let event: unknown;
          try { event = JSON.parse(rawData) as unknown; }
          catch { throw new ImageServiceFailure('invalid', 'sent', 'The image service returned an invalid stream event.'); }
          if (!isRecord(event) || typeof event.type !== 'string') return;
          if (event.type === 'error') {
            const error = isRecord(event.error) ? event.error : event;
            const errorUsage = event.usage ?? error.usage;
            if (errorUsage !== undefined) receiveUsage(errorUsage, emittedPartials.size);
            await archivePaidProviderResponse(event);
            if (isModerationError(error)) throw new ImageServiceFailure('content', 'sent');
            throw new ImageServiceFailure('unknown', 'sent', 'The image service stream failed.', undefined, 'upstream-temporary');
          }
          if (event.type === 'image_edit.partial_image') {
            await archivePaidProviderResponse(event);
            if (!finiteInteger(event.partial_image_index, 0, OPENAI_PARTIAL_IMAGE_COUNT - 1) || !validString(event.b64_json, MAX_IMAGE_PROVIDER_RESPONSE_BYTES, 1)) return;
            hasProviderImage = true;
            emittedPartials.add(event.partial_image_index);
            if (event.partial_image_index <= lastPartialIndex) return;
            const partialBytes = providerPngBytes(event.b64_json, carrierWidth, carrierHeight);
            if (!partialBytes || signal.aborted) return;
            try {
              const partialPixels = await runWorkerRaster(signal, async () => {
                const partialDecoded = await decodePngPixels(partialBytes);
                const composed = compose(partialDecoded.data);
                return encodeGeneralImagePixels(width, height, composed.pixels);
              });
              if (partialPixels && !signal.aborted) {
                lastPartialIndex = event.partial_image_index;
                onPartial!({ index: event.partial_image_index, total: OPENAI_PARTIAL_IMAGE_COUNT, pixels: partialPixels });
              }
            } catch { /* Malformed partial frames are ignored; only the completed frame settles the candidate. */ }
            return;
          }
          if (event.type === 'image_edit.completed') {
            receiveUsage(event.usage, emittedPartials.size);
            await archivePaidProviderResponse(event);
            if (!validString(event.b64_json, MAX_IMAGE_PROVIDER_RESPONSE_BYTES, 1)) throw new ImageServiceFailure('invalid', 'sent', 'The image service did not return a same-dimension PNG result.');
            completedB64 = event.b64_json;
          }
        };
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            totalBytes += next.value.byteLength;
            if (totalBytes > maxStreamBytes) throw new ImageServiceFailure('invalid', 'sent', 'Provider response exceeded the configured size limit.');
            appendChunk(decoder.decode(next.value, { stream: true }));
            let sep = buffer.indexOf('\n\n');
            while (sep >= 0) {
              const block = buffer.slice(0, sep);
              buffer = buffer.slice(sep + 2);
              await handleEventBlock(block);
              sep = buffer.indexOf('\n\n');
            }
          }
          appendChunk(decoder.decode());
          if (buffer.trim()) await handleEventBlock(buffer);
        } finally { await reader.cancel().catch(() => undefined); }
        rawImages = [completedB64 ? providerPngBytes(completedB64, carrierWidth, carrierHeight) : null];
      } else {
        const payload = await boundedOpenAIJson(response, MAX_IMAGE_PROVIDER_RESPONSE_BYTES * count);
        if (isRecord(payload)) receiveUsage(payload.usage, 0);
        await archivePaidProviderResponse(payload);
        if (!isRecord(payload) || !Array.isArray(payload.data) || payload.data.length !== count) throw new ImageServiceFailure('invalid', 'sent');
        rawImages = payload.data.map((data: unknown) => isRecord(data) && validString(data.b64_json, MAX_IMAGE_PROVIDER_RESPONSE_BYTES, 1)
          ? providerPngBytes(data.b64_json, carrierWidth, carrierHeight)
          : null);
      }
      if (signal.aborted) {
        hasProviderImage ||= rawImages.some(image => image !== null);
        const evidences = buildEvidences();
        const failure = new ImageServiceFailure('unknown', 'sent', 'Image edit stopped after dispatch; usage settled.', undefined, undefined, receipts[0], receipts);
        attachAdapterSettlementEvidence(failure, evidences[0]!);
        attachAdapterBatchSettlementEvidence(failure, evidences);
        throw failure;
      }
      const evidences = buildEvidences();
      const processed = await Promise.allSettled(rawImages.map((imageBytes, ordinal) => runWorkerRaster(upstreamAbort.signal, async (): Promise<GeneralImageServiceResult> => {
        if (imageBytes === null) throw new ImageServiceFailure('invalid', 'sent', 'The image service did not return a same-dimension PNG result.');
        const decoded = await decodePngPixels(imageBytes);
        hasProviderImage = true;
        const composed = compose(decoded.data);
        const pixels = encodeGeneralImagePixels(width, height, composed.pixels);
        if (pixels === null) throw new ImageServiceFailure('invalid', 'sent', 'The image service returned invalid pixel data.');
        const baseMeasurements = { ...capPaidCarrierMeasurements({ ...(focus ? { ...geminiFocusWindowMeasurements(focus), cropWidth: focus.width, cropHeight: focus.height } : {}), providerImageBytes, ...pasteZoneFacts(request.pasteZone), ...composed.measurements }, usage && actual !== null ? 29 : 31), providerAlphaPixels: composed.providerAlphaPixels };
        const result: GeneralImageServiceResult = {
          pixels,
          summary: composed.facts ? `External image-edit candidate received. ${composed.facts}` : 'External image-edit candidate received.',
          measurements: baseMeasurements, ...receipts[ordinal]!,
          // Native n results share request-level usage; cost is allocated evenly with the remainder in the first arms.
          ...(usage && actual !== null ? { usage, measurements: { ...baseMeasurements, usageRequestImages: count, usageRequestCostMicros: actual } } : {}),
        };
        return attachAdapterSettlementEvidence(result, evidences[ordinal]!);
      })));
      return processed.map(result => {
        if (result.status === 'rejected') throw result.reason;
        return result.value;
      });
    } catch (error) {
      const failure = error instanceof ImageServiceFailure ? error : new ImageServiceFailure('invalid', 'sent');
      const evidences = buildEvidences(!hasProviderImage);
      const failureReceipts = actual === null && !hasProviderImage ? quotes.map(noChargeReceipt) : receipts;
      const wrapped = new ImageServiceFailure(failure.kind, failure.dispatch, failure.message, failure.diagnostic, failure.reason, failureReceipts[0], failureReceipts);
      attachAdapterSettlementEvidence(wrapped, evidences[0]!);
      attachAdapterBatchSettlementEvidence(wrapped, evidences);
      throw wrapped;
    } finally {
      clearTimeout(upstreamTimer);
      uploadSource.fill(0);
      windowSource?.fill(0);
      windowMask?.fill(0);
    }
  }
  return {
    async status(signal) {
      signal.throwIfAborted();
      if (!available) throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.');
      return descriptor;
    },
    imageEdit: async (request, signal, onPartial) => (await editImages(request, 1, signal, onPartial))[0]!,
    imageEditMany: (request, count, signal, onPartial) => editImages(request, count, signal, onPartial),
  };
}
