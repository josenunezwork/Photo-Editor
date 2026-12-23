import { assertSourceFrame } from './paidCarrierFrameCheck';
import { archivePaidProviderInputs, archivePaidProviderResponse, paidCarrierDiagnostics } from './paidResponseArchive';
import { runWorkerRaster } from './computePool';
import { GEMINI_IMAGE_MAX_OUTPUT_TOKENS, GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS, geminiImageActualCost, geminiImageCostBound, geminiImagePublishedPrice, geminiNoImageActualCost, geminiRegional2KCostBound, geminiRegionalLowCostBound, geminiTotalsOnlyCost } from './imagePrices';
import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import {
  GEMINI_SAME_PHOTO_REFERENCE_LABEL,
  GEMINI_SAME_PHOTO_REFERENCE_ROLE,
  GEMINI_SAME_PHOTO_REFERENCE_SHARING,
  GEMINI_SELECTED_REFERENCE_ROLE,
  GEMINI_SELECTED_REFERENCE_SHARING,
  prepareGeminiSelectedReference,
  geminiSelectedReferenceParts,
  verifySamePhotoReferenceAgainstSource,
  type GeminiSelectedReferenceContext,
  type PreparedGeminiSelectedReference,
} from './geminiSelectedReferenceContext';
import { createGeminiFrameMapping, prepareGeminiFullFrame, prepareGeminiFullFrameMask, mapGeminiFullFrame, geminiFrameMappingMeasurements, planGeminiFocusWindow, measureGeminiFocusWindowAnchors, cropGeminiFocusWindow, focusWindowFrameCutSides, geminiFocusWindowMeasurements, registerGeminiCarrierFrame, geminiPlaneComponentBoxes, GEMINI_AVOID_BISECT_MIN_PIXELS, GEMINI_SURGICAL_FOCUS_LIMITS, type GeminiFocusWindow, type GeminiPixelRect, type GeminiFrameMapping } from './geminiFrameMapping';
import { pasteZoneFacts, sentPasteZone } from './pasteZonePlanes';
import { capPaidCarrierMeasurements, composePaidCarrierResult, pasteBackArea, softZonePastePlane, type GeminiTaskRegions, type GenerativeSoftZone } from './composePaidCarrierResult';
export { capPaidCarrierMeasurements as capGeminiMeasurements, composePaidCarrierResult as composeGeminiCarrierResult, type GeminiTaskRegions } from './composePaidCarrierResult';
import { detectPaidPatchKind, isPaidPatchKind, paidPatchPrompt, PaidPatchSubjectError, type PaidPatchKind } from './paidPatchPrompt';
import { geminiEditInput, geminiMaskBox, geminiMaskFreeBrief, geminiRegionalCoreBox, geminiRegionalMaskImageNeeded, geminiRegionalMaskTarget, geminiRegionalPromptBytes, geminiRegionalSourceJpeg, geminiThinkingLevelForPatchKind } from './geminiEditInput';
import { requestTargetRects } from './targetBoxes';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, GENERAL_IMAGE_RESPONSE_FINISH_REASONS, type GeneralImageImageResponseDiagnostic, type GeneralImageResponseFinishReason } from '@/lib/automation/generalImage/errors';
import { ImageServiceFailure, imageFailureForStatus, markImageQuotaRefusal } from './imageServiceFailure';
import { attachAdapterSettlementEvidence, carryAdapterSettlementEvidence, type AdapterSettlementEvidence } from './paidImageCall';
import { IMAGE_ESCALATION_RECIPIENTS, recordImageEscalation } from './imageEscalationReceipt';
import { reportImageDispatchSize, reportImageUploadStarting } from './imageDispatchSize';
import { admitImageRequest } from './postedImageRequests';
import { newerListedModel } from './modelCatalog';
import { createAnsweredModelGuard, isAnsweredAsModel } from './answeredModel';
/** Node-only, fixed-recipient image editing; source and mask remain task-bound. */
import { Buffer } from 'node:buffer';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodeGeminiJpeg, readGeminiJpegGeometry, GeminiJpegDecodeFailure } from './geminiJpegDecode';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { composeGeminiGraphicPrint, geminiGraphicMaskPlane, geminiGraphicPrintInput, geminiGraphicReferencePng, geminiGraphicReferenceTokens, isGeminiGraphicPrintRequest, placeGeminiGraphicWindow } from './geminiGraphicPrint';
import { GEMINI_HARD_MASK_PATCH_KINDS, GEMINI_HARD_MASK_REVISION_SUFFIX, geminiHardMaskImageSize, geminiHardMaskPlane, geminiHardMaskRequestBody, planGeminiHardMaskWindow, readGeminiPngGeometry, type GeminiRegionalMaskMode } from './geminiHardMask';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  approvedReferencesOf,
  GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS,
  GENERAL_IMAGE_DEFAULT_SAME_PHOTO_REFERENCE_PURPOSE,
} from '@/lib/automation/generalImage/approvedReferences';
import {
  GENERAL_IMAGE_UPSTREAM_FAILURE_MESSAGE_MAX_CHARS,
  parseGeneralImageUpstreamFailureReason,
  sanitizeGeneralImageUpstreamFailureText,
} from '@/lib/automation/generalImage/imageReceipt';
import { GENERAL_IMAGE_LIMITS, type GeneralImageApprovedReference, type GeneralImageImageReceipt, type GeneralImagePixels, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageUpstreamFailureReason } from '@/lib/automation/generalImage/types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Models, revisions and canvases — Endpoints, model names, execution revisions, byte limits, canvases and service options.
//   2. Bounded reads and upstream failures — Abort handling, size-bounded bodies and the upstream failure parser.
//   3. Canvas, full-frame and reference planning — Canvas choice, focus windows, soft zones, approved and same-photo references, carrier padding.
//   4. Response envelopes and image bytes — Finish reasons, the response envelope summary and the admitted JPEG.
//   5. Service factories and routing — The public factories, lite-first routing and the request pipeline.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Models, revisions and canvases ────────────────────────────────────────
const CATALOG = 'https://generativelanguage.googleapis.com/v1/models';
// Stable Interactions rejects image input. The beta endpoint supports the inline image and the steps response.
const INTERACTIONS = IMAGE_ESCALATION_RECIPIENTS.gemini;
const INTERACTIONS_API_REVISION = '2026-05-20';
const GEMINI_GENERATION_BLOCK_CODES = new Set([
  'safety', 'recitation', 'language', 'prohibited_content', 'spii', 'blocklist',
  'image_safety', 'image_prohibited_content', 'image_recitation', 'image_other', 'content_blocked',
]);
/** The default (owner, 2026-12-08): Nano Banana 3, the newest Gemini image model (ADR 0156). */
const REVIEWED_MODEL = 'gemini-nano-banana-3';
export const GEMINI_IMAGE_DEFAULT_MODEL = REVIEWED_MODEL;
/** The previous default stays admitted, priced and on its own canvases so a saved configuration still runs. */
export const GEMINI_IMAGE_NANO_BANANA_2_1_MODEL = 'gemini-nano-banana-2.1' as const;
/** Opt-in Nano Banana 2 Lite: 1K only, its own revision suffix, hold and usage pricing. The default stays REVIEWED_MODEL. */
export const GEMINI_IMAGE_LITE_MODEL = 'gemini-3.1-flash-lite-image';
export type GeminiImageModel = typeof REVIEWED_MODEL | typeof GEMINI_IMAGE_NANO_BANANA_2_1_MODEL | typeof GEMINI_IMAGE_LITE_MODEL;
export const GEMINI_IMAGE_LITE_REVISION_SUFFIX = '-lite-v1';
/** Nano Banana 3 bodies differ from 2.1 (own canvases, no max_output_tokens), so they carry their own revision suffix. */
export const GEMINI_IMAGE_NANO_BANANA_3_REVISION_SUFFIX = '-nb3-v1';
export const GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS = 300_000;
const LITE_RATIOS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']);
export const GEMINI_IMAGE_EXECUTION_REVISION = 'gemini-image-jpeg-v4';
export const GEMINI_IMAGE_2K_EXECUTION_REVISION = 'gemini-image-jpeg-2k-v3';
export const GEMINI_IMAGE_FULL_FRAME_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-v3';
export const GEMINI_IMAGE_FULL_FRAME_2K_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-2k-v3';
// v4 adds the automatic focus window: a small edit mask is sent as a magnified crop. Large masks keep the v3 body bytes.
export const GEMINI_IMAGE_FULL_FRAME_FOCUS_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-v4';
export const GEMINI_IMAGE_FULL_FRAME_FOCUS_2K_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-2k-v4';
export const GEMINI_IMAGE_FULL_FRAME_AUTO_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-auto-v3';
export const GEMINI_IMAGE_FULL_FRAME_FOCUS_AUTO_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-auto-v4';
export const GEMINI_IMAGE_FULL_FRAME_REFERENCE_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-reference-v3';
export const GEMINI_IMAGE_FULL_FRAME_REFERENCE_2K_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-reference-2k-v3';
export const GEMINI_IMAGE_REFERENCE_MAX_REQUEST_BYTES = 48 * 1024 * 1024;
// 2.1: the live models list (2026-12-06) gives 65,536 input tokens; the bound prices twice that at $1.50 per million, 4,096
// output tokens at $30, 32,768 separately billed thought tokens at $7.50 per million and one 2K image at $0.0504
// (geminiImageCostBound, $0.62). Nano Banana 3 (read 2026-12-08) has the same rates and twice the input limit (131,072),
// so its bound is $0.81; both stay below this $1.50 hold, which is unchanged. See the model and pricing pages:
// https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-2.1
// https://aistudio.google.com/docs/pricing#gemini-nano-banana-3
export const GEMINI_IMAGE_MIN_RESERVATION_MICROS = 1_500_000;
export const GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS = 150_000;
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

interface Canvas { readonly width: number; readonly height: number; readonly ratio: string }
const CANVASES: readonly Canvas[] = [
  { ratio: '1:1', width: 1024, height: 1024 }, { ratio: '2:3', width: 848, height: 1264 },
  { ratio: '3:2', width: 1264, height: 848 }, { ratio: '3:4', width: 896, height: 1200 },
  { ratio: '4:3', width: 1200, height: 896 }, { ratio: '4:5', width: 928, height: 1152 },
  { ratio: '5:4', width: 1152, height: 928 }, { ratio: '9:16', width: 768, height: 1376 },
  { ratio: '16:9', width: 1376, height: 768 }, { ratio: '21:9', width: 1584, height: 672 },
  { ratio: '1:4', width: 512, height: 2048 }, { ratio: '4:1', width: 2048, height: 512 },
  { ratio: '1:8', width: 384, height: 3072 }, { ratio: '8:1', width: 3072, height: 384 },
];
/**
 * Nano Banana 3 1K canvases, from https://aistudio.google.com/docs/image-generation#aspect-ratios-and-image-size (read
 * 2026-12-08). They differ from 2.1 for every ratio but 1:1, 1:4 and 4:1; 3:2 (1248x832) and 4:5 (895x1120) were
 * confirmed live on 2026-12-08.
 */
const NANO_BANANA_3_CANVASES: readonly Canvas[] = Object.freeze([
  { ratio: '1:1', width: 1024, height: 1024 }, { ratio: '2:3', width: 832, height: 1248 },
  { ratio: '3:2', width: 1248, height: 832 }, { ratio: '3:4', width: 864, height: 1152 },
  { ratio: '4:3', width: 1152, height: 864 }, { ratio: '4:5', width: 895, height: 1120 },
  { ratio: '5:4', width: 1120, height: 895 }, { ratio: '9:16', width: 756, height: 1344 },
  { ratio: '16:9', width: 1344, height: 756 }, { ratio: '21:9', width: 1493, height: 640 },
  { ratio: '1:4', width: 512, height: 2048 }, { ratio: '4:1', width: 2048, height: 512 },
  { ratio: '1:8', width: 352, height: 2816 }, { ratio: '8:1', width: 2816, height: 352 },
].map(canvas => Object.freeze(canvas)));
/**
 * 2K canvases for the ten aspect ratios every Gemini 3 image model documents (twice each 1K canvas). Each size was
 * confirmed live on gemini-nano-banana-2.1 on 2026-12-06 (one probe per ratio; 1:1 and 3:2 by the imgneon probes).
 */
export const GEMINI_2K_CANVASES: readonly Canvas[] = Object.freeze([
  { ratio: '1:1', width: 2048, height: 2048 }, { ratio: '2:3', width: 1696, height: 2528 },
  { ratio: '3:2', width: 2528, height: 1696 }, { ratio: '3:4', width: 1792, height: 2400 },
  { ratio: '4:3', width: 2400, height: 1792 }, { ratio: '4:5', width: 1856, height: 2304 },
  { ratio: '5:4', width: 2304, height: 1856 }, { ratio: '9:16', width: 1536, height: 2752 },
  { ratio: '16:9', width: 2752, height: 1536 }, { ratio: '21:9', width: 3168, height: 1344 },
].map(canvas => Object.freeze(canvas)));
/** Nano Banana 3 2K canvases for the same ten ratios, from the same table (read 2026-12-08); the largest is 4.13 MP. */
export const GEMINI_NANO_BANANA_3_2K_CANVASES: readonly Canvas[] = Object.freeze([
  { ratio: '1:1', width: 2048, height: 2048 }, { ratio: '2:3', width: 1664, height: 2496 },
  { ratio: '3:2', width: 2496, height: 1664 }, { ratio: '3:4', width: 1752, height: 2336 },
  { ratio: '4:3', width: 2336, height: 1752 }, { ratio: '4:5', width: 1817, height: 2272 },
  { ratio: '5:4', width: 2272, height: 1817 }, { ratio: '9:16', width: 1530, height: 2720 },
  { ratio: '16:9', width: 2720, height: 1530 }, { ratio: '21:9', width: 3061, height: 1312 },
].map(canvas => Object.freeze(canvas)));
/** `false` is the 2.1 table (the historical default for offline callers), `true` the Lite table. */
export type GeminiCanvasModel = boolean | GeminiImageModel;
interface CanvasTable { readonly oneK: readonly Canvas[]; readonly twoK: readonly Canvas[]; readonly focus2K: readonly Canvas[]; readonly autoFullFrame2K: Canvas }
function canvasTable(model: GeminiCanvasModel): CanvasTable {
  return model === REVIEWED_MODEL ? NANO_BANANA_3_TABLE : model === true || model === GEMINI_IMAGE_LITE_MODEL ? LITE_TABLE : NANO_BANANA_2_1_TABLE;
}
function byRatioCloseness(canvases: readonly Canvas[], width: number, height: number): Canvas[] {
  const target = width / height;
  return [...canvases].sort((a, b) => Math.abs(Math.log(a.width / a.height / target)) - Math.abs(Math.log(b.width / b.height / target)) || a.width * a.height - b.width * b.height);
}

export interface GeminiImageServiceOptions {
  readonly apiKey: string;
  /** '1K' (default), '2K', or 'auto' (full-frame only: chooses 2K when padded focus crop or frame exceeds 1024 px or upscale detail is requested). */
  readonly imageSize?: '1K' | '2K' | 'auto';
  readonly maxCostMicrosPerCall: number;
  /** Omitted = 'gemini-nano-banana-3' (the default); 'gemini-nano-banana-2.1' keeps its bodies for saved configurations; Lite is an explicit opt-in. */
  readonly model?: GeminiImageModel;
  readonly fetcher?: typeof fetch;
  /** Told once the model list is read: a newer Nano Banana than the default, or null. The call still goes to the default. */
  readonly onNewerModel?: (model: string | null) => void;
  /**
   * Full-frame only. 'off' (default) keeps the v3 transport whose outbound bytes the lean runner pins; 'auto' selects the
   * v4 revision and sends a magnified window around a small edit mask (see planGeminiFocusWindow).
   */
  readonly focusWindow?: 'off' | 'auto';
  /** Full-frame only. When true, per-request disclosed `approvedReference` assets are attached via geminiSelectedReferenceParts. */
  readonly allowApprovedReference?: boolean;
  /** Full-frame only. 'report' runs the deterministic collateral gate (change outside the cited boxes) on the result. */
  readonly collateralGate?: 'off' | 'report';
  /**
   * Research-only, full-frame only: the task's object masks on the native frame, for the collateral gate. A size
   * mismatch is ignored and measured (taskRegionsMismatch).
   */
  readonly taskRegions?: GeminiTaskRegions | null;
  /**
   * Low-frequency ring-referenced drift correction mode. 'apply' (default) removes mild carrier exposure/white-balance
   * drift measured on the boundary ring (|ΔL*| <= 4, |Δa*|,|Δb*| <= 3) outside any person mask; 'measure' reports only.
   */
  readonly driftMode?: 'apply' | 'measure';
  /** Provider request timeout in milliseconds; Stop never cuts off an already-sent call early. */
  readonly requestTimeoutMs?: number;
  /**
   * Regional (cropOnly) paid patches only. 'auto' (default) sends the black/white mask image only when the target is
   * spatially ambiguous or the kind needs it (see geminiRegionalMaskImageNeeded); 'always' restores the mask on every call.
   */
  readonly regionalMaskImage?: 'auto' | 'always';
  /**
   * Nano Banana 3 regional removals, clean plates and repairs only (2.1 and Lite never change). 'envelope' sends the
   * mask picture and its sentence on an aspect canvas; 'hard-mask' sends the crop at native size as a tagged base image
   * with a tagged binary mask and asks for a PNG reply; 'auto' (default) uses the hard mask for removals only
   * (GEMINI_HARD_MASK_AUTO_PATCH_KINDS).
   * A crop the hard mask cannot take (photo under 512 px a side, over the 2K budget, not opaque) keeps the envelope.
   */
  readonly regionalMask?: GeminiRegionalMaskMode;
}
/**
 * The kinds 'auto' (the default) sends with the hard mask: removals (owner decision 2026-12-08, for a mask that is not
 * worse than the envelope). The mask is neighbour-safe: the target and its shadow with a margin, never a neighbouring
 * object; a call whose target a neighbour overlaps goes as the envelope. The hard mask sends the envelope's crop grown
 * with real photo to at least 512 px a side, at the crop's own resolution as PNG, with the binary mask. A crop it
 * cannot take, or whose price bound exceeds the call's hold, keeps the envelope; `regionalMask: 'envelope'` forces the
 * envelope for every kind. Clean plates and repairs stay on the envelope unless 'hard-mask' is set.
 */
export const GEMINI_HARD_MASK_AUTO_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set<PaidPatchKind>(['remove']);
/** 'auto' sends a different set of kinds with the hard mask than 'hard-mask' does, so receipts and caches tell them apart. */
export const GEMINI_HARD_MASK_AUTO_REVISION_SUFFIX = '-mask-remove-v1';
export const GEMINI_REGIONAL_MASK_DEFAULT: GeminiRegionalMaskMode = 'auto';

export interface GeminiImageService {
  status(signal: AbortSignal): Promise<Readonly<{ provider: 'gemini'; model: string; maxCostMicrosPerCall: number; executionRevision: string }>>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
}


// ── 2. Bounded reads and upstream failures ───────────────────────────────────
function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Request cancelled.', 'AbortError');
}
async function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  abortIfNeeded(signal);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('Request cancelled.', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort)).catch(() => {});
  });
}
async function boundedJson(response: Response, limit: number, diagnoseJson = false, signal?: AbortSignal): Promise<unknown> {
  if (!response.ok || !response.body) throw new Error('Gemini service request failed.');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('Gemini response exceeded its limit.'); }
      parts.push(item.value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.byteLength; }
  if (signal) abortIfNeeded(signal);
  try { return JSON.parse(new TextDecoder().decode(result)) as unknown; }
  catch (error) { if (diagnoseJson && error instanceof SyntaxError) throw responseFailure('response-json'); throw error; }
}
async function boundedErrorBodyAllowNonOk(response: Response, limit: number, signal?: AbortSignal): Promise<Readonly<{ payload: unknown; rawText: string | null }>> {
  if (!response.body) return { payload: null, rawText: null };
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => undefined); return { payload: null, rawText: null }; }
      parts.push(item.value);
    }
  } catch {
    return { payload: null, rawText: null };
  } finally { reader.releaseLock(); }
  if (signal?.aborted) return { payload: null, rawText: null };
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.byteLength; }
  const decoded = new TextDecoder().decode(result);
  try { return { payload: JSON.parse(decoded) as unknown, rawText: decoded }; }
  catch { return { payload: null, rawText: decoded }; }
}

function readStringField(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }
  return undefined;
}

function readBlockedSafetyCategories(raw: unknown): string | undefined {
  if (!Array.isArray(raw)) return undefined;
  const blocked: string[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const category = readStringField(item, ['category']);
    if (!category) continue;
    const prob = typeof item.probability === 'string' ? item.probability.toUpperCase() : '';
    if (item.blocked === true || prob === 'HIGH' || prob === 'MEDIUM') {
      if (!blocked.includes(category)) blocked.push(category);
    }
  }
  return blocked.length > 0 ? blocked.join(',') : undefined;
}

/**
 * Extracts bounded, credential-free and image-byte-free upstream diagnostic fields from a Gemini non-OK response
 * settled as not-billed so receipts and planner tool results explain why the call failed.
 */
export function extractGeminiUpstreamFailure(
  httpStatus: number,
  errorPayload: unknown,
  rawText: string | null = null,
  extraSecrets: readonly string[] = [],
): GeneralImageUpstreamFailureReason {
  let rawFinish: string | undefined;
  let rawBlock: string | undefined;
  let rawMessage: string | undefined;

  if (isRecord(errorPayload)) {
    const errObj = isRecord(errorPayload.error) ? errorPayload.error : null;
    const promptFeedback = isRecord(errorPayload.promptFeedback)
      ? errorPayload.promptFeedback
      : isRecord(errorPayload.prompt_feedback)
        ? errorPayload.prompt_feedback
        : null;
    const candidates = Array.isArray(errorPayload.candidates) ? errorPayload.candidates.filter(isRecord) : [];
    const steps = Array.isArray(errorPayload.steps)
      ? errorPayload.steps.filter(isRecord)
      : Array.isArray(errorPayload.outputs)
        ? errorPayload.outputs.filter(isRecord)
        : [];
    const details = errObj && Array.isArray(errObj.details) ? errObj.details.filter(isRecord) : [];

    rawFinish = readStringField(errorPayload, ['finishReason', 'finish_reason', 'stopReason', 'stop_reason'])
      ?? (errObj ? readStringField(errObj, ['finishReason', 'finish_reason']) : undefined);
    if (!rawFinish) {
      for (const candidate of candidates) {
        rawFinish = readStringField(candidate, ['finishReason', 'finish_reason']);
        if (rawFinish) break;
      }
    }
    if (!rawFinish) {
      for (const step of steps) {
        rawFinish = readStringField(step, ['finishReason', 'finish_reason', 'stopReason', 'stop_reason']);
        if (rawFinish) break;
      }
    }
    if (!rawFinish) {
      for (const detail of details) {
        rawFinish = readStringField(detail, ['finishReason', 'finish_reason'])
          ?? (isRecord(detail.metadata) ? readStringField(detail.metadata, ['finishReason', 'finish_reason']) : undefined);
        if (rawFinish) break;
      }
    }

    rawBlock = (promptFeedback ? readStringField(promptFeedback, ['blockReason', 'block_reason']) : undefined)
      ?? readStringField(errorPayload, ['blockReason', 'block_reason', 'safetyReason', 'safety_reason'])
      ?? (errObj ? readStringField(errObj, ['blockReason', 'block_reason', 'safetyReason', 'safety_reason']) : undefined)
      ?? (promptFeedback ? readBlockedSafetyCategories(promptFeedback.safetyRatings ?? promptFeedback.safety_ratings) : undefined)
      ?? readBlockedSafetyCategories(errorPayload.safetyRatings ?? errorPayload.safety_ratings)
      ?? (errObj ? readBlockedSafetyCategories(errObj.safetyRatings ?? errObj.safety_ratings) : undefined);
    if (!rawBlock) {
      for (const candidate of candidates) {
        rawBlock = readBlockedSafetyCategories(candidate.safetyRatings ?? candidate.safety_ratings);
        if (rawBlock) break;
      }
    }
    if (!rawBlock) {
      for (const detail of details) {
        rawBlock = readStringField(detail, ['reason', 'blockReason', 'block_reason']);
        if (rawBlock) break;
      }
    }
    if (!rawBlock && errObj) {
      rawBlock = readStringField(errObj, ['code', 'status']);
    }

    rawMessage = (errObj ? readStringField(errObj, ['message']) : undefined)
      ?? (promptFeedback ? readStringField(promptFeedback, ['blockReasonMessage', 'block_reason_message']) : undefined)
      ?? readStringField(errorPayload, ['message', 'finishMessage', 'finish_message']);
    if (!rawMessage) {
      for (const candidate of candidates) {
        rawMessage = readStringField(candidate, ['finishMessage', 'finish_message']);
        if (rawMessage) break;
      }
    }
    if (!rawMessage) {
      for (const step of steps) {
        if (Array.isArray(step.content)) {
          for (const item of step.content) {
            if (isRecord(item) && item.type === 'text' && typeof item.text === 'string' && item.text.trim().length > 0) {
              rawMessage = item.text;
              break;
            }
          }
        }
        if (rawMessage) break;
      }
    }
  } else if (typeof rawText === 'string' && rawText.trim().length > 0) {
    rawMessage = rawText;
  }

  const finishReason = rawFinish ? sanitizeGeneralImageUpstreamFailureText(rawFinish, 80, extraSecrets) : undefined;
  const blockReason = rawBlock ? sanitizeGeneralImageUpstreamFailureText(rawBlock, 120, extraSecrets) : undefined;
  const message = rawMessage
    ? sanitizeGeneralImageUpstreamFailureText(rawMessage, GENERAL_IMAGE_UPSTREAM_FAILURE_MESSAGE_MAX_CHARS, extraSecrets)
    : undefined;

  const candidate: GeneralImageUpstreamFailureReason = {
    ...(Number.isSafeInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? { httpStatus } : {}),
    ...(finishReason ? { finishReason } : {}),
    ...(blockReason ? { blockReason } : {}),
    ...(message ? { message } : {}),
  };
  return parseGeneralImageUpstreamFailureReason(candidate) ?? Object.freeze({ httpStatus: Math.max(100, Math.min(599, Math.trunc(httpStatus))) });
}
// ── 3. Canvas, full-frame and reference planning ─────────────────────────────
function canvasFor(width: number, height: number, imageSize: '1K' | '2K', canvasModel: GeminiCanvasModel = false): Canvas | null {
  const table = canvasTable(canvasModel);
  const canvases = imageSize === '2K' ? table.twoK : table.oneK;
  const candidates = canvases.filter(canvas => canvas.width >= width && canvas.height >= height);
  candidates.sort((a, b) => Math.abs(Math.log(a.width / a.height / (width / height))) - Math.abs(Math.log(b.width / b.height / (width / height))) || a.width * a.height - b.width * b.height);
  return candidates[0] ?? null;
}
const FOCUS_1K_RATIOS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9']);
function buildCanvasTable(oneK: readonly Canvas[], twoK: readonly Canvas[]): CanvasTable {
  return Object.freeze({
    oneK, twoK,
    focus2K: twoK.filter(canvas => FOCUS_1K_RATIOS.has(canvas.ratio)),
    // The only 2K carrier automatic full-photo sizing may choose (unchanged from before all ten 2K ratios).
    autoFullFrame2K: twoK.find(canvas => canvas.ratio === '3:2')!,
  });
}
const NANO_BANANA_2_1_TABLE = buildCanvasTable(CANVASES, GEMINI_2K_CANVASES);
const LITE_TABLE = buildCanvasTable(CANVASES.filter(canvas => LITE_RATIOS.has(canvas.ratio)), GEMINI_2K_CANVASES);
const NANO_BANANA_3_TABLE = buildCanvasTable(NANO_BANANA_3_CANVASES, GEMINI_NANO_BANANA_3_2K_CANVASES);

export function isGeminiUpscaleDetailPrompt(prompt: string): boolean {
  return /\b(upscal\w*|enlarg\w*|super[- ]?res\w*|high[- ]?res\w*|crisp\s+detail|1000\s*px)\b/i.test(prompt);
}

export interface GeminiFullFramePlan {
  readonly imageSize: '1K' | '2K';
  readonly canvas: Canvas;
  readonly focus: GeminiFocusWindow | null;
  readonly mapping: GeminiFrameMapping;
}

export const FOCUS_WINDOW_MIN_EXTERIOR_TEXTURE_SHARE = 0.22;
export const FOCUS_WINDOW_MIN_FULL_FRAME_SHARE_GAIN = 0.04;
const FOCUS_WINDOW_ANCHOR_GRADIENT = 12;
const FOCUS_WINDOW_MIN_TEXTURED_PIXELS = 256;

/**
 * Verifies a magnified focus crop retains enough unmasked exterior texture anchors for post-edit registration.
 * On studio-white product photos where a wide text mask covers most of the cropped object, cropping away
 * exterior landmarks can drop unmasked texture below 22% and cause alignment rejection; falling back to the
 * full frame keeps all rigid anchors visible.
 */
export function focusWindowHasEnoughExteriorAnchors(
  source: Uint8Array | null | undefined,
  mask: Uint8Array | null,
  width: number,
  height: number,
  focus: GeminiFocusWindow,
): boolean {
  const count = width * height;
  if (!source || !mask || source.length !== count * 4 || mask.length !== count * 4 || width < 3 || height < 3) return true;
  const fx0 = focus.x;
  const fy0 = focus.y;
  const fx1 = focus.x + focus.width;
  const fy1 = focus.y + focus.height;
  let fullTotTex = 0;
  let fullOutTex = 0;
  let focusTotTex = 0;
  let focusOutTex = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    const inFocusY = y >= fy0 && y < fy1;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const off = idx * 4;
      if (source[off + 3]! === 0) continue;
      const r = source[off]!;
      const g = source[off + 1]!;
      const b = source[off + 2]!;
      const nL = off - 4;
      const nR = off + 4;
      const nU = off - width * 4;
      const nD = off + width * 4;
      const textured = (
        Math.abs(r - source[nL]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(g - source[nL + 1]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(b - source[nL + 2]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(r - source[nR]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(g - source[nR + 1]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(b - source[nR + 2]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(r - source[nU]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(g - source[nU + 1]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(b - source[nU + 2]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(r - source[nD]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(g - source[nD + 1]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
        || Math.abs(b - source[nD + 2]!) >= FOCUS_WINDOW_ANCHOR_GRADIENT
      );
      if (!textured) continue;
      const unmasked = mask[off + 3]! === 0;
      fullTotTex += 1;
      if (unmasked) fullOutTex += 1;
      if (inFocusY && x >= fx0 && x < fx1) {
        focusTotTex += 1;
        if (unmasked) focusOutTex += 1;
      }
    }
  }
  if (focusTotTex < FOCUS_WINDOW_MIN_TEXTURED_PIXELS || fullTotTex < FOCUS_WINDOW_MIN_TEXTURED_PIXELS) return true;
  const focusOutShare = focusOutTex / focusTotTex;
  const fullOutShare = fullOutTex / fullTotTex;
  return !(focusOutShare < FOCUS_WINDOW_MIN_EXTERIOR_TEXTURE_SHARE && fullOutShare > focusOutShare + FOCUS_WINDOW_MIN_FULL_FRAME_SHARE_GAIN);
}

/**
 * The request's soft zone as target-grid planes: red nonzero = core, green nonzero = protected, blue nonzero = where the
 * reply may be written (read only after the reply: nothing that is sent may depend on it); cropped to the focus
 * window when there is one. A soft zone that does not match the source grid is refused before anything is sent.
 */
function decodeGeminiSoftZone(pixels: GeneralImagePixels, width: number, height: number): Uint8Array {
  const rgba = pixels.width === width && pixels.height === height ? decodeGeneralImagePixels(pixels) : null;
  if (!rgba) throw new ImageServiceFailure('input', 'notSent', 'The soft zone does not match the photo.', undefined, 'invalid-input');
  return rgba;
}
function geminiSoftZonePlanes(rgba: Uint8Array, focus: GeminiFocusWindow | null): GenerativeSoftZone {
  const window = focus ? cropGeminiFocusWindow(rgba, focus) : rgba;
  const count = window.length / 4, core = new Uint8Array(count), protectedPixels = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    if (window[i * 4]) core[i] = 255;
    if (window[i * 4 + 1]) protectedPixels[i] = 255;
  }
  const paste = softZonePastePlane(window);
  if (window !== rgba) window.fill(0);
  rgba.fill(0);
  return { core, protectedPixels, ...(paste ? { paste } : {}) };
}

/**
 * Selects the full-frame or focus-window carrier and effective size ('1K' | '2K').
 * Under imageSize 'auto', uses the 3:2 '2K' canvas (2528x1696 on 2.1, 2496x1664 on Nano Banana 3) whenever the padded focus crop or unmasked frame has
 * max(width, height) > 1024 or upscale detail mode is active (when admitted by mapping aspect tolerance), and '1K'
 * otherwise. Fixed '1K' and '2K' modes preserve exact historical carrier selection.
 */
export function selectGeminiFullFramePlan(
  width: number,
  height: number,
  mask: Uint8Array | null,
  prompt: string,
  imageSize: '1K' | '2K' | 'auto',
  focusMode: 'off' | 'auto',
  canvasModel: GeminiCanvasModel = false,
  source: Uint8Array | null = null,
  cropOnly = false,
  patchKind?: PaidPatchKind,
  avoidBisectBoxes?: readonly GeminiPixelRect[],
): GeminiFullFramePlan | null {
  const table = canvasTable(canvasModel);
  const lite = canvasModel === true || canvasModel === GEMINI_IMAGE_LITE_MODEL;
  const FOCUS_2K_CANVASES = table.focus2K, AUTO_FULL_FRAME_2K = table.autoFullFrame2K;
  if (cropOnly) {
    const wholeFrame = fullFrameCanvasFor(width, height, '1K', canvasModel) ?? undefined;
    const surgical = patchKind === 'surgical-repair' || (patchKind === undefined && detectPaidPatchKind(prompt) === 'surgical-repair');
    const surgicalOptions = surgical
      ? {
          surgical: true as const,
          targetScaleCap: GEMINI_SURGICAL_FOCUS_LIMITS.defaultTargetScaleCap,
          source,
        }
      : avoidBisectBoxes?.length ? { avoidBisectBoxes } : undefined;
    const sizes: readonly ('1K' | '2K')[] = imageSize === 'auto' && !lite ? ['1K', '2K'] : [imageSize === 'auto' ? '1K' : imageSize];
    const maskBox = mask ? geminiMaskBox(mask, width, height) : null;
    for (const size of sizes) {
      // 2K tries the canvas closest to the target box's ratio first and keeps the first that admits the crop.
      const canvases = size === '2K'
        ? (maskBox ? byRatioCloseness(FOCUS_2K_CANVASES, maskBox.width, maskBox.height) : FOCUS_2K_CANVASES)
        : table.oneK.filter(candidate => FOCUS_1K_RATIOS.has(candidate.ratio));
      let best: { plan: GeminiFullFramePlan; anchorsReady: boolean; cropArea: number } | null = null;
      for (const canvas of canvases) {
        if (size === '2K' && !surgical && best) break;
        const focus = planGeminiFocusWindow(mask, width, height, canvas.width, canvas.height, wholeFrame, true, surgicalOptions);
        if (!focus || !focusWindowHasEnoughExteriorAnchors(source, mask, width, height, focus)) continue;
        const plan: GeminiFullFramePlan = { imageSize: size, canvas, focus, mapping: focus.mapping };
        if (!surgical) {
          if (!best || canvas.width * canvas.height < best.plan.canvas.width * best.plan.canvas.height) {
            best = { plan, anchorsReady: true, cropArea: focus.width * focus.height };
          }
          continue;
        }
        const stats = source ? measureGeminiFocusWindowAnchors(source, mask, width, height, focus) : null;
        const anchorsReady = !stats || (stats.exteriorAnchorCount >= GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchors
          && stats.focusExteriorShare >= GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchorShare);
        const cropArea = focus.width * focus.height;
        const better = !best
          || (anchorsReady && !best.anchorsReady)
          || (anchorsReady === best.anchorsReady && (cropArea < best.cropArea
            || (cropArea === best.cropArea && canvas.width * canvas.height < best.plan.canvas.width * best.plan.canvas.height)));
        if (better) best = { plan, anchorsReady, cropArea };
      }
      if (best) return best.plan;
    }
    return null;
  }
  if (imageSize !== 'auto') {
    const canvas = fullFrameCanvasFor(width, height, imageSize, canvasModel);
    if (!canvas) return null;
    const frameMapping = createGeminiFrameMapping(width, height, canvas.width, canvas.height);
    if (!frameMapping) return null;
    const rawFocus = focusMode === 'auto' ? planGeminiFocusWindow(mask, width, height, canvas.width, canvas.height) : null;
    const focus = rawFocus && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, rawFocus) ? rawFocus : null;
    return { imageSize, canvas, focus, mapping: focus ? focus.mapping : frameMapping };
  }
  const fullFrame1K = fullFrameCanvasFor(width, height, '1K', canvasModel);
  const upscaleDetail = isGeminiUpscaleDetailPrompt(prompt);
  if (mask !== null && focusMode === 'auto') {
    // Automatic sizing of a full-photo request keeps the historical 3:2-only 2K carrier, so it never sends more of the photo
    // than before; the other 2K ratios serve regional crops and explicit 2K requests.
    const focus2K = !lite ? planGeminiFocusWindow(mask, width, height, AUTO_FULL_FRAME_2K.width, AUTO_FULL_FRAME_2K.height, fullFrame1K ?? undefined) : null;
    if (focus2K && (Math.max(focus2K.width, focus2K.height) > 1024 || upscaleDetail) && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, focus2K)) {
      return { imageSize: '2K', canvas: AUTO_FULL_FRAME_2K, focus: focus2K, mapping: focus2K.mapping };
    }
    const planned2K = focus2K ? { canvas: AUTO_FULL_FRAME_2K, focus: focus2K } : null;
    const candidates1K = table.oneK.filter(c => FOCUS_1K_RATIOS.has(c.ratio));
    let best1K: { canvas: Canvas; focus: GeminiFocusWindow; scale: number } | null = null;
    for (const candidateCanvas of candidates1K) {
      const candidateFocus = planGeminiFocusWindow(mask, width, height, candidateCanvas.width, candidateCanvas.height, fullFrame1K ?? undefined);
      if (!candidateFocus) continue;
      const distortion = Math.max(candidateFocus.mapping.scaleX / candidateFocus.mapping.scaleY, candidateFocus.mapping.scaleY / candidateFocus.mapping.scaleX);
      const scale = Math.min(candidateFocus.mapping.scaleX, candidateFocus.mapping.scaleY) / distortion;
      if (!best1K || scale > best1K.scale + 1e-6 || (Math.abs(scale - best1K.scale) <= 1e-6 && candidateCanvas.width * candidateCanvas.height < best1K.canvas.width * best1K.canvas.height)) {
        best1K = { canvas: candidateCanvas, focus: candidateFocus, scale };
      }
    }
    if (best1K) {
      if (planned2K && focus2K && Math.max(best1K.focus.width, best1K.focus.height) > 1024 && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, focus2K)) {
        return { imageSize: '2K', canvas: planned2K.canvas, focus: focus2K, mapping: focus2K.mapping };
      }
      if (focusWindowHasEnoughExteriorAnchors(source, mask, width, height, best1K.focus)) {
        return { imageSize: '1K', canvas: best1K.canvas, focus: best1K.focus, mapping: best1K.focus.mapping };
      }
    }
  }
  if (!lite && (Math.max(width, height) > 1024 || upscaleDetail)) {
    const canvas2K = createGeminiFrameMapping(width, height, AUTO_FULL_FRAME_2K.width, AUTO_FULL_FRAME_2K.height) ? AUTO_FULL_FRAME_2K : null;
    if (canvas2K) {
      const mapping2K = createGeminiFrameMapping(width, height, canvas2K.width, canvas2K.height);
      if (mapping2K) return { imageSize: '2K', canvas: canvas2K, focus: null, mapping: mapping2K };
    }
  }
  if (!fullFrame1K) return null;
  const mapping1K = createGeminiFrameMapping(width, height, fullFrame1K.width, fullFrame1K.height);
  return mapping1K ? { imageSize: '1K', canvas: fullFrame1K, focus: null, mapping: mapping1K } : null;
}

function prepareApprovedReferenceForRequest(
  approved: GeneralImageApprovedReference,
  request: GeneralImageServiceRequest,
  targetBytes: Uint8Array,
  maskBytes: Uint8Array | null,
  expectedDigest?: string,
): PreparedGeminiSelectedReference {
  if (!isRecord(approved) || approved.disclosed !== true || !isRecord(approved.asset) || approved.asset.role !== 'reference' || typeof approved.purpose !== 'string' || !approved.purpose.trim()) {
    throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
  }
  const refBytes = decodeGeneralImagePixels(approved.asset);
  if (!refBytes) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
  let refSha: string;
  try {
    refSha = createHash('sha256').update(refBytes).digest('hex');
  } finally {
    refBytes.fill(0);
  }
  if ((approved.pixelSha256 !== undefined && approved.pixelSha256 !== refSha) || (expectedDigest !== undefined && expectedDigest !== refSha)) {
    throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference digest mismatch.');
  }
  try {
    return prepareGeminiSelectedReference({
      sharing: GEMINI_SELECTED_REFERENCE_SHARING,
      taskId: request.taskId,
      intentEpoch: request.intentEpoch,
      targetPixelSha256: createHash('sha256').update(targetBytes).digest('hex'),
      targetWidth: request.source.width,
      targetHeight: request.source.height,
      maskPixelSha256: maskBytes ? createHash('sha256').update(maskBytes).digest('hex') : null,
      reference: {
        assetId: approved.asset.id,
        role: GEMINI_SELECTED_REFERENCE_ROLE,
        purpose: approved.purpose,
        width: approved.asset.width,
        height: approved.asset.height,
        rgbaBase64: approved.asset.rgbaBase64,
        pixelSha256: refSha,
      },
    });
  } catch {
    throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
  }
}

function approvedReferenceSnapshot(request: GeneralImageServiceRequest): string {
  const entries = approvedReferencesOf(request);
  return JSON.stringify(entries.map(item => [item.asset.id, item.purpose, item.asset.rgbaBase64, item.disclosed, item.pixelSha256 ?? null]));
}

function samePhotoReferenceSnapshot(request: GeneralImageServiceRequest): string {
  const ref = request.samePhotoReference;
  if (!ref) return '';
  return JSON.stringify([
    ref.rect.x, ref.rect.y, ref.rect.width, ref.rect.height,
    ref.asset.id, ref.asset.width, ref.asset.height, ref.asset.rgbaBase64,
    ref.sourcePixelSha256, ref.pixelSha256, ref.purpose ?? null,
  ]);
}

function prepareSamePhotoReferenceForRequest(
  request: GeneralImageServiceRequest,
  targetBytes: Uint8Array,
  maskBytes: Uint8Array | null,
): PreparedGeminiSelectedReference {
  const verified = verifySamePhotoReferenceAgainstSource(
    request.samePhotoReference,
    request.source.width,
    request.source.height,
    targetBytes,
  );
  if (!verified) {
    throw new ImageServiceFailure('input', 'notSent', 'Gemini same-photo reference digest mismatch.');
  }
  try {
    return prepareGeminiSelectedReference({
      sharing: GEMINI_SAME_PHOTO_REFERENCE_SHARING,
      taskId: request.taskId,
      intentEpoch: request.intentEpoch,
      targetPixelSha256: verified.sourceSha256,
      targetWidth: request.source.width,
      targetHeight: request.source.height,
      maskPixelSha256: maskBytes ? createHash('sha256').update(maskBytes).digest('hex') : null,
      reference: {
        assetId: verified.parsed.asset.id,
        role: GEMINI_SAME_PHOTO_REFERENCE_ROLE,
        purpose: verified.parsed.purpose ?? GENERAL_IMAGE_DEFAULT_SAME_PHOTO_REFERENCE_PURPOSE,
        width: verified.parsed.asset.width,
        height: verified.parsed.asset.height,
        rgbaBase64: verified.parsed.asset.rgbaBase64,
        pixelSha256: verified.cropSha256,
      },
    });
  } catch {
    throw new ImageServiceFailure('input', 'notSent', 'Gemini same-photo reference context is not admitted.');
  }
}

// Exact Nano Banana 2.1 and 3 sizes: https://aistudio.google.com/docs/image-generation#aspect-ratios-and-image-size
function fullFrameCanvasFor(width: number, height: number, imageSize: '1K' | '2K', canvasModel: GeminiCanvasModel = false): Canvas | null {
  const table = canvasTable(canvasModel);
  const canvases = imageSize === '2K' ? table.twoK : table.oneK;
  const candidates = canvases.filter(canvas => createGeminiFrameMapping(width, height, canvas.width, canvas.height) !== null);
  candidates.sort((a, b) => Math.abs(Math.log(a.width / a.height / (width / height))) - Math.abs(Math.log(b.width / b.height / (width / height))) || a.width * a.height - b.width * b.height);
  return candidates[0] ?? null;
}
function pad(source: Uint8Array, width: number, height: number, canvas: Canvas, x: number, y: number): Uint8Array {
  const output = new Uint8Array(canvas.width * canvas.height * 4);
  for (let row = 0; row < height; row++) output.set(source.subarray(row * width * 4, (row + 1) * width * 4), ((row + y) * canvas.width + x) * 4);
  return output;
}
function maskGuide(mask: Uint8Array, width: number, height: number, canvas: Canvas, x: number, y: number): Uint8Array {
  const guide = new Uint8Array(canvas.width * canvas.height * 4);
  for (let index = 3; index < guide.length; index += 4) guide[index] = 255;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const source = (row * width + column) * 4;
    const destination = ((row + y) * canvas.width + column + x) * 4;
    guide[destination] = guide[destination + 1] = guide[destination + 2] = mask[source + 3] ?? 0;
  }
  return guide;
}
/** The source-sized window of the padded carrier, padding discarded; the caller zeroes it after use. */
function carrierWindow(candidate: Uint8Array, width: number, height: number, canvas: Canvas, x: number, y: number): Uint8Array {
  const output = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) output.set(candidate.subarray(((row + y) * canvas.width + x) * 4, ((row + y) * canvas.width + x + width) * 4), row * width * 4);
  return output;
}
/** The full-frame instruction; a focus window says it is a magnified crop so the model keeps, never invents, framing. */
export function geminiFullFrameInstruction(carrierWidth: number, carrierHeight: number, focused: boolean, prompt: string): string {
  return focused
    ? `Edit the first image as requested while preserving its exact framing, object positions, scale and perspective. The entire first image is the edit target, with no padding to remove. It is a magnified crop of a larger photo that continues past every edge: do not invent new framing, scene edges, borders or vignettes, and do not reframe, zoom, crop or resize the returned image. Return exactly ${carrierWidth} by ${carrierHeight} pixels. ${prompt}`
    : `Edit the first image as requested while preserving its exact framing, object positions, scale and perspective. The entire first image is the edit target, with no padding to remove. It is a fixed full-frame rendering of the source, not a crop or reference. Do not reframe, zoom, crop, add borders or resize the returned image. Return exactly ${carrierWidth} by ${carrierHeight} pixels. ${prompt}`;
}
/** Returns true if a parsed Interactions response contains any model-output image part, so billing never under-counts a produced image. */
function geminiPayloadContainsImage(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  if (Array.isArray(payload.steps)) {
    for (const step of payload.steps) {
      if (!isRecord(step) || !Array.isArray(step.content)) continue;
      for (const item of step.content) {
        if (isRecord(item) && item.type === 'image') return true;
      }
    }
  }
  if (Array.isArray(payload.outputs)) {
    for (const item of payload.outputs) {
      if (isRecord(item) && item.type === 'image') return true;
    }
  }
  return false;
}

// ── 4. Response envelopes and image bytes ────────────────────────────────────
const KNOWN_INTERACTIONS_STATUSES: ReadonlySet<string> = new Set([
  'completed', 'in_progress', 'incomplete', 'failed', 'cancelled', 'requires_action',
]);
const KNOWN_RESPONSE_FINISH_REASONS: ReadonlySet<string> = new Set(GENERAL_IMAGE_RESPONSE_FINISH_REASONS);

function normalizeResponseFinishReason(raw: string): GeneralImageResponseFinishReason {
  const normalized = raw.trim().toUpperCase().replace(/-/g, '_');
  return KNOWN_RESPONSE_FINISH_REASONS.has(normalized)
    ? normalized as GeneralImageResponseFinishReason
    : 'UNKNOWN';
}

function readEnvelopeFinishReason(payload: Record<string, unknown>): GeneralImageResponseFinishReason | undefined {
  const incompleteDetails = isRecord(payload.incomplete_details)
    ? payload.incomplete_details
    : isRecord(payload.incompleteDetails)
      ? payload.incompleteDetails
      : null;
  const promptFeedback = isRecord(payload.promptFeedback)
    ? payload.promptFeedback
    : isRecord(payload.prompt_feedback)
      ? payload.prompt_feedback
      : null;
  const errObj = isRecord(payload.error) ? payload.error : null;
  let raw = readStringField(payload, ['finishReason', 'finish_reason', 'stopReason', 'stop_reason'])
    ?? (incompleteDetails ? readStringField(incompleteDetails, ['reason']) : undefined)
    ?? (promptFeedback ? readStringField(promptFeedback, ['blockReason', 'block_reason']) : undefined)
    ?? (errObj ? readStringField(errObj, ['code', 'status']) : undefined);
  if (!raw && Array.isArray(payload.steps)) {
    for (const step of payload.steps) {
      if (!isRecord(step)) continue;
      raw = readStringField(step, ['finishReason', 'finish_reason', 'stopReason', 'stop_reason']);
      if (raw) break;
    }
  }
  if (!raw && Array.isArray(payload.outputs)) {
    for (const output of payload.outputs) {
      if (!isRecord(output)) continue;
      raw = readStringField(output, ['finishReason', 'finish_reason', 'stopReason', 'stop_reason']);
      if (raw) break;
    }
  }
  if (!raw && Array.isArray(payload.candidates)) {
    for (const candidate of payload.candidates) {
      if (!isRecord(candidate)) continue;
      raw = readStringField(candidate, ['finishReason', 'finish_reason']);
      if (raw) break;
    }
  }
  if (raw) return normalizeResponseFinishReason(raw);
  if (typeof payload.status === 'string' && payload.status !== 'completed' && KNOWN_INTERACTIONS_STATUSES.has(payload.status)) {
    return normalizeResponseFinishReason(payload.status);
  }
  return undefined;
}

/**
 * Produces a closed, bounded structural summary of a rejected Interactions payload without
 * echoing raw provider text, private model identifiers, credentials, or image bytes.
 */
export function summarizeGeminiResponseEnvelope(
  payload: unknown,
  expectedModel: string,
): Readonly<{ finishReason?: GeneralImageResponseFinishReason; stepSummary: string }> {
  if (!isRecord(payload)) {
    return Object.freeze({ stepSummary: 'payload=non-object' });
  }
  const status = typeof payload.status === 'string'
    ? (KNOWN_INTERACTIONS_STATUSES.has(payload.status) ? payload.status : 'other')
    : payload.status === undefined ? 'missing' : 'other';
  const modelState = isAnsweredAsModel(expectedModel, payload.model) ? 'match' : payload.model === undefined ? 'missing' : 'mismatch';
  const parts: string[] = [`status=${status}`, `model=${modelState}`];
  if (!Array.isArray(payload.steps)) {
    parts.push('steps=missing');
    if (Array.isArray(payload.outputs)) {
      parts.push(`outputs=${Math.min(payload.outputs.length, 999)}`);
    }
  } else if (payload.steps.length === 0) {
    parts.push('steps=0');
  } else {
    const stepCounts = { thought: 0, model_output: 0, function_call: 0, function_result: 0, error: 0, other: 0 };
    const contentCounts = { image: 0, text: 0, thought: 0, uri: 0, image_thought: 0, other: 0 };
    for (const step of payload.steps) {
      if (!isRecord(step) || typeof step.type !== 'string') {
        stepCounts.other += 1;
        continue;
      }
      if (step.type === 'thought') stepCounts.thought += 1;
      else if (step.type === 'model_output') {
        stepCounts.model_output += 1;
        if (Array.isArray(step.content)) {
          for (const item of step.content) {
            if (!isRecord(item) || typeof item.type !== 'string') {
              contentCounts.other += 1;
              continue;
            }
            if (item.type === 'image') {
              contentCounts.image += 1;
              if (item.uri !== undefined) contentCounts.uri += 1;
              if (item.thought === true) contentCounts.image_thought += 1;
            } else if (item.type === 'text') contentCounts.text += 1;
            else if (item.type === 'thought') contentCounts.thought += 1;
            else contentCounts.other += 1;
          }
        }
      } else if (step.type === 'function_call') stepCounts.function_call += 1;
      else if (step.type === 'function_result') stepCounts.function_result += 1;
      else if (step.type === 'error') stepCounts.error += 1;
      else stepCounts.other += 1;
    }
    const contentTokens: string[] = [];
    for (const key of ['image', 'text', 'thought', 'uri', 'image_thought', 'other'] as const) {
      if (contentCounts[key] > 0) contentTokens.push(`${key}:${contentCounts[key]}`);
    }
    const stepTokens: string[] = [];
    for (const key of ['thought', 'model_output', 'function_call', 'function_result', 'error', 'other'] as const) {
      if (stepCounts[key] === 0) continue;
      stepTokens.push(key === 'model_output' && contentTokens.length > 0
        ? `model_output:${stepCounts[key]}[${contentTokens.join(',')}]`
        : `${key}:${stepCounts[key]}`);
    }
    parts.push(`steps=${payload.steps.length}(${stepTokens.join(',')})`);
  }
  if (isRecord(payload.usage)) {
    const out = payload.usage.total_output_tokens;
    const thoughtTok = payload.usage.total_thought_tokens;
    if (typeof out === 'number' && Number.isSafeInteger(out) && out >= 0) parts.push(`out=${out}`);
    if (typeof thoughtTok === 'number' && Number.isSafeInteger(thoughtTok) && thoughtTok >= 0) parts.push(`thought_tok=${thoughtTok}`);
  }
  const finishReason = readEnvelopeFinishReason(payload);
  const stepSummary = parts.join(';').slice(0, 160);
  return Object.freeze({
    ...(finishReason ? { finishReason } : {}),
    stepSummary,
  });
}

function responseFailure(
  reason: GeneralImageResponseFailureReason,
  receipt?: GeneralImageImageReceipt,
  envelopeSummary?: Readonly<{ finishReason?: GeneralImageResponseFinishReason; stepSummary: string }>,
): ImageServiceFailure {
  const diagnostic: GeneralImageImageResponseDiagnostic = (reason === 'response-envelope' || reason === 'image-count') && envelopeSummary
    ? {
        revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION,
        reason,
        ...(envelopeSummary.finishReason ? { finishReason: envelopeSummary.finishReason } : {}),
        stepSummary: envelopeSummary.stepSummary,
      }
    : { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason };
  return new ImageServiceFailure('invalid', 'sent', 'Gemini did not return one admitted JPEG image.', diagnostic, undefined, receipt);
}
type GeneralImageResponseFailureReason = Exclude<GeneralImageImageResponseDiagnostic['reason'], 'image-geometry'>;
function imageBytes(
  payload: unknown,
  model: string,
  canvas: Canvas,
  receipt: GeneralImageImageReceipt | undefined,
  cropMapping: GeminiFrameMapping | null,
  canvasModel: GeminiCanvasModel,
  hardMask = false,
): { bytes: Uint8Array; width: number; height: number; alternateMapping: GeminiFrameMapping | null } {
  const invalid = (reason: GeneralImageResponseFailureReason) =>
    responseFailure(reason, receipt, reason === 'response-envelope' || reason === 'image-count' ? summarizeGeminiResponseEnvelope(payload, model) : undefined);
  if (!isRecord(payload) || payload.status !== 'completed' || !isAnsweredAsModel(model, payload.model) || !Array.isArray(payload.steps)) throw invalid('response-envelope');
  const images: unknown[] = [];
  for (const step of payload.steps) {
    if (!isRecord(step) || typeof step.type !== 'string') throw invalid('response-envelope');
    if (step.type === 'thought') continue;
    if (step.type !== 'model_output' || !Array.isArray(step.content)) throw invalid('response-envelope');
    for (const item of step.content) if (isRecord(item) && item.type === 'image') images.push(item);
  }
  if (images.length !== 1 || !isRecord(images[0])) throw invalid('image-count');
  const image = images[0];
  if (image.thought === true || image.uri !== undefined) throw invalid('response-envelope');
  // A hard-mask call asks for PNG at the base's native size; every other call admits one JPEG.
  if (image.mime_type !== (hardMask ? 'image/png' : 'image/jpeg')) throw invalid('image-mime');
  if (typeof image.data !== 'string' || image.data.length > MAX_RESPONSE_BYTES || image.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw invalid('image-encoding');
  const bytes = Buffer.from(image.data, 'base64');
  if (bytes.toString('base64') !== image.data) throw invalid('image-encoding');
  const frame = hardMask ? readGeminiPngGeometry(bytes) : readGeminiJpegGeometry(bytes);
  if (!frame) throw invalid('jpeg-profile');
  if (frame.width === canvas.width && frame.height === canvas.height) return { bytes, ...frame, alternateMapping: null };
  // The response can snap to another 1K canvas. The requested tier still bounds the call and an unrequested 2K
  // output cannot enter the 1K decode path. Bind the inverse to the original crop, including its pixel centres.
  if (cropMapping && canvasTable(canvasModel).oneK.some(allowed => allowed.width === frame.width && allowed.height === frame.height)) {
    const alternateMapping = createGeminiFrameMapping(cropMapping.sourceWidth, cropMapping.sourceHeight, frame.width, frame.height);
    if (alternateMapping && Math.max(alternateMapping.scaleX / alternateMapping.scaleY, alternateMapping.scaleY / alternateMapping.scaleX) <= 1.08) {
      return { bytes, ...frame, alternateMapping };
    }
  }
  throw new ImageServiceFailure('invalid', 'sent', 'Gemini did not return one admitted JPEG image.', { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason: 'image-geometry', expectedWidth: canvas.width, expectedHeight: canvas.height, observedWidth: frame.width, observedHeight: frame.height }, undefined, receipt);
}

/** Decodes a hard-mask PNG reply after its geometry was admitted; the reply must be fully opaque like the base it edits. */
async function decodeGeminiPng(bytes: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  let decoded: Awaited<ReturnType<typeof decodePngPixels>>;
  try { decoded = await decodePngPixels(bytes); }
  catch { throw new GeminiJpegDecodeFailure(); }
  if (decoded.width !== width || decoded.height !== height || decoded.data.length !== width * height * 4) throw new GeminiJpegDecodeFailure();
  for (let index = 3; index < decoded.data.length; index += 4) {
    if (decoded.data[index] !== 255) { decoded.data.fill(0); throw new GeminiJpegDecodeFailure(); }
  }
  return decoded.data;
}

// ── 5. Service factories and routing ─────────────────────────────────────────
export function createGeminiImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal(options);
}
/** Production full-frame Gemini image service: automatic focus-window crop, dynamic 2K sizing, and disclosed approved references. */
export function createGeminiFullFrameImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal({
    ...options,
    focusWindow: options.focusWindow ?? 'auto',
    imageSize: options.imageSize ?? 'auto',
    allowApprovedReference: options.allowApprovedReference ?? true,
  }, true);
}
/** Regional patch kinds Lite handles first: removals, clean plates (rim/halo cleanup) and paste harmonising. */
export const GEMINI_ROUTINE_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate', 'paste-harmonize']);
const ROUTED_TARGET_MEMORY = 512;
type GeminiRouteDescriptor = NonNullable<GeneralImageServiceRequest['imageService']>;
type GeminiRoutableService<D extends GeminiRouteDescriptor> = Readonly<{ status(signal: AbortSignal): Promise<D>; imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult> }>;

/**
 * Routes each call to one model. Routine 1K regional patches (GEMINI_ROUTINE_PATCH_KINDS, cropOnly, no same-photo donor)
 * go to `routine` (Nano Banana 2 Lite, ~4 s); everything else (structural repair, additions, relighting, outpainting,
 * full-frame requests, crops that need 2K) goes to `structural` (the default, Nano Banana 3). A Lite refusal before dispatch
 * (crop needs 2K, Lite missing from the catalog, allowance) moves the same call to the structural model at no cost. A dispatched Lite attempt is
 * never re-sent inside the call (its reservation covers one call); the next call for the same target (task, intent
 * epoch, region) is the one retry and goes to the structural model. status() reports the structural identity, so holds, admission and
 * execution revisions are unchanged.
 */
export const GEMINI_ROUTED_REVISION_SUFFIX = '-route-lite-first-v1';
export function createGeminiRoutedImageService<D extends GeminiRouteDescriptor>(services: Readonly<{ routine: GeminiRoutableService<D>; structural: GeminiRoutableService<D> }>): GeminiRoutableService<D> {
  const dispatched = new Set<string>();
  const remember = (key: string) => {
    dispatched.delete(key);
    dispatched.add(key);
    if (dispatched.size > ROUTED_TARGET_MEMORY) dispatched.delete(dispatched.values().next().value!);
  };
  // Every result and receipt names the model that actually served the call; the routed identity names the routing.
  const basis = (model: string) => `Gemini Interactions ${model} (lite-first routing) Standard USD from reported usage`;
  const named = <T extends GeneralImageServiceResult>(result: T, model: string): T => carryAdapterSettlementEvidence(result, { ...result, pricingBasis: basis(model) });
  const namedFailure = (error: unknown, model: string): unknown => {
    if (!(error instanceof ImageServiceFailure) || !error.receipt) return error;
    return carryAdapterSettlementEvidence(error, new ImageServiceFailure(error.kind, error.dispatch, error.message, error.diagnostic, error.reason, { ...error.receipt, pricingBasis: basis(model) }, error.receipts));
  };
  // A catalog failure before any request is built is a not-sent model-unavailable failure, never a raw error.
  const structuralIdentity = async (signal: AbortSignal): Promise<D> => {
    try { return await services.structural.status(signal); }
    catch (error) {
      if (error instanceof ImageServiceFailure) throw error;
      throw new ImageServiceFailure('model-unavailable', 'notSent');
    }
  };
  async function serve(service: GeminiRoutableService<D>, request: GeneralImageServiceRequest, signal: AbortSignal, identity: D): Promise<GeneralImageServiceResult> {
    try { return named(await service.imageEdit(request.imageService ? { ...request, imageService: identity } : request, signal), identity.model); }
    catch (error) { throw namedFailure(error, identity.model); }
  }
  async function imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult> {
    const kind = isPaidPatchKind(request.patchKind) ? request.patchKind : detectPaidPatchKind(request.prompt);
    const key = JSON.stringify([request.taskId, request.intentEpoch, request.targetRegionId ?? null]);
    const routine = request.cropOnly === true && kind !== undefined && GEMINI_ROUTINE_PATCH_KINDS.has(kind)
      && request.samePhotoReference === undefined && !dispatched.has(key);
    if (routine) {
      let identity: D | null = null;
      try { identity = await services.routine.status(signal); }
      catch { if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent'); }
      if (identity) {
        try {
          const result = await serve(services.routine, request, signal, identity);
          remember(key);
          return result;
        } catch (error) {
          if (!(error instanceof ImageServiceFailure) || error.dispatch !== 'notSent' || signal.aborted) {
            remember(key);
            throw error;
          }
        }
      }
    }
    return serve(services.structural, request, signal, await structuralIdentity(signal));
  }
  return Object.freeze({
    status: async (signal: AbortSignal) => {
      const identity = await structuralIdentity(signal);
      return { ...identity, executionRevision: identity.executionRevision + GEMINI_ROUTED_REVISION_SUFFIX };
    },
    imageEdit,
  });
}
/** Research-only full-frame mapping; preserves default focusWindow: 'off' and imageSize: '1K'. */
export function createExperimentalGeminiFullFrameImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal(options, true);
}
export interface ExperimentalGeminiFullFrameSelectedReferenceImageServiceOptions extends GeminiImageServiceOptions { readonly selectedReference: GeminiSelectedReferenceContext }
/** The research host explicitly selects and discloses one task-bound reference; ordinary requests cannot add one. */
export function createExperimentalGeminiFullFrameSelectedReferenceImageService(options: ExperimentalGeminiFullFrameSelectedReferenceImageServiceOptions): GeminiImageService {
  let selectedReference: PreparedGeminiSelectedReference;
  try { selectedReference = prepareGeminiSelectedReference(options.selectedReference); }
  catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference context is not admitted.'); }
  return createGeminiImageServiceInternal({ apiKey: options.apiKey, imageSize: options.imageSize, maxCostMicrosPerCall: options.maxCostMicrosPerCall, model: options.model, fetcher: options.fetcher, focusWindow: options.focusWindow, collateralGate: options.collateralGate, taskRegions: options.taskRegions }, true, selectedReference);
}
function createGeminiImageServiceInternal(options: GeminiImageServiceOptions, fullFrame = false, selectedReference?: PreparedGeminiSelectedReference): GeminiImageService {
  const imageSize = options.imageSize ?? '1K';
  if (imageSize !== '1K' && imageSize !== '2K' && imageSize !== 'auto') throw new Error('Gemini image size is not admitted.');
  if (imageSize === 'auto' && (!fullFrame || selectedReference)) throw new Error('Gemini dynamic image size requires the full-frame carrier.');
  const focusMode = options.focusWindow ?? 'off';
  // The padded and reference carriers bind the whole target; only the plain full-frame mapping may crop.
  if (focusMode !== 'off' && (focusMode !== 'auto' || !fullFrame || selectedReference)) throw new Error('Gemini focus window is not admitted.');
  const allowApprovedReference = options.allowApprovedReference === true;
  if (allowApprovedReference && (!fullFrame || selectedReference)) throw new Error('Gemini approved reference requires the full-frame carrier.');
  const gateMode = options.collateralGate ?? 'off';
  if (gateMode !== 'off' && (gateMode !== 'report' || !fullFrame)) throw new Error('Gemini collateral gate is not admitted.');
  const taskRegions = options.taskRegions ?? null;
  if (taskRegions !== null && (!fullFrame)) throw new Error('Gemini task regions are not admitted.');
  if (selectedReference && !fullFrame) throw new Error('Gemini selected reference transport is not admitted.');
  const imageModel = options.model ?? REVIEWED_MODEL;
  if (imageModel !== REVIEWED_MODEL && imageModel !== GEMINI_IMAGE_NANO_BANANA_2_1_MODEL && imageModel !== GEMINI_IMAGE_LITE_MODEL) throw new Error('Gemini image model is not admitted.');
  const lite = imageModel === GEMINI_IMAGE_LITE_MODEL;
  // Nano Banana 3 rejects max_output_tokens ("not supported for this model", live 2026-12-08); 2.1 and Lite keep it.
  const sendsOutputCap = imageModel !== REVIEWED_MODEL;
  if (lite && imageSize !== '1K') throw new Error('Gemini Lite image model supports only the 1K carrier.');
  const baseRevision = selectedReference
    ? (imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_REFERENCE_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_REFERENCE_EXECUTION_REVISION)
    : fullFrame && focusMode === 'auto'
    ? (imageSize === 'auto' ? GEMINI_IMAGE_FULL_FRAME_FOCUS_AUTO_EXECUTION_REVISION : imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_FOCUS_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_FOCUS_EXECUTION_REVISION)
    : fullFrame
    ? (imageSize === 'auto' ? GEMINI_IMAGE_FULL_FRAME_AUTO_EXECUTION_REVISION : imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_EXECUTION_REVISION)
    : imageSize === '2K' ? GEMINI_IMAGE_2K_EXECUTION_REVISION : GEMINI_IMAGE_EXECUTION_REVISION;
  const regionalMask = options.regionalMask ?? GEMINI_REGIONAL_MASK_DEFAULT;
  if (regionalMask !== 'envelope' && regionalMask !== 'hard-mask' && regionalMask !== 'auto') throw new Error('Gemini regional mask mode is not admitted.');
  // Only Nano Banana 3 has the tagged mask; a mode that can send it changes the identity so caches never mix body shapes.
  const hardMaskKinds: ReadonlySet<PaidPatchKind> = imageModel !== REVIEWED_MODEL || regionalMask === 'envelope' ? new Set()
    : regionalMask === 'hard-mask' ? GEMINI_HARD_MASK_PATCH_KINDS : GEMINI_HARD_MASK_AUTO_PATCH_KINDS;
  const executionRevision = lite ? baseRevision + GEMINI_IMAGE_LITE_REVISION_SUFFIX
    : imageModel === REVIEWED_MODEL ? baseRevision + GEMINI_IMAGE_NANO_BANANA_3_REVISION_SUFFIX + (hardMaskKinds.size === 0 ? '' : regionalMask === 'auto' ? GEMINI_HARD_MASK_AUTO_REVISION_SUFFIX : GEMINI_HARD_MASK_REVISION_SUFFIX) : baseRevision;
  const key = options.apiKey.trim();
  const cap = options.maxCostMicrosPerCall;
  const fullFrameMinimum = lite ? GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS : GEMINI_IMAGE_MIN_RESERVATION_MICROS;
  const minimumCeiling = lite || selectedReference
    ? fullFrameMinimum : GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS;
  if (!key || !Number.isSafeInteger(cap) || cap < minimumCeiling || cap > 100_000_000) throw new Error('Gemini image service configuration is unavailable.');
  const fetcher = options.fetcher ?? fetch;
  const requestTimeoutMs = Math.max(10, Math.round(options.requestTimeoutMs ?? 300_000));
  const regionalMaskImage = options.regionalMaskImage ?? 'auto';
  if (regionalMaskImage !== 'auto' && regionalMaskImage !== 'always') throw new Error('Gemini regional mask option is not admitted.');
  const answered = createAnsweredModelGuard();
  const replacedModel = (dispatch: 'sent' | 'notSent', diagnostic?: GeneralImageImageResponseDiagnostic, receipt?: GeneralImageImageReceipt) => new ImageServiceFailure('model-unavailable', dispatch, 'The reply named another model.', diagnostic, 'model-replaced', receipt);
  let model: string | null = null;
  let pending: { controller: AbortController; waiters: number; promise: Promise<string> } | null = null;
  async function resolveModel(signal: AbortSignal): Promise<string> {
    const names: string[] = [];
    let next: string | null = null;
    const pages = new Set<string>();
    for (let page = 0; page < 10; page++) {
      const url = new URL(CATALOG);
      url.searchParams.set('pageSize', '1000');
      if (next !== null) url.searchParams.set('pageToken', next);
      const response = await fetcher(url.toString(), { headers: { 'x-goog-api-key': key }, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
      const payload = await boundedJson(response, MAX_CATALOG_BYTES);
      if (!isRecord(payload) || !Array.isArray(payload.models) || payload.models.length > 1000) throw new Error('Gemini model catalog is invalid.');
      for (const item of payload.models) {
        if (!isRecord(item) || typeof item.name !== 'string' || item.name.length > 128) throw new Error('Gemini model catalog is invalid.');
        names.push(item.name.replace(/^models\//, ''));
      }
      if (payload.nextPageToken === undefined || payload.nextPageToken === '') { next = null; break; }
      if (typeof payload.nextPageToken !== 'string' || payload.nextPageToken.length > 512 || pages.has(payload.nextPageToken)) throw new Error('Gemini model catalog is invalid.');
      next = payload.nextPageToken; pages.add(next);
    }
    if (next !== null) throw new Error('Gemini model catalog is incomplete.');
    if (lite) { if (!names.includes(GEMINI_IMAGE_LITE_MODEL)) throw new Error('Gemini Lite image model is unavailable.'); return GEMINI_IMAGE_LITE_MODEL; }
    // A saved configuration that names 2.1 keeps running on 2.1 while the catalog still lists it.
    if (imageModel === GEMINI_IMAGE_NANO_BANANA_2_1_MODEL) {
      if (!names.includes(GEMINI_IMAGE_NANO_BANANA_2_1_MODEL)) throw new Error('Gemini image model is unavailable.');
      return GEMINI_IMAGE_NANO_BANANA_2_1_MODEL;
    }
    // A newer Nano Banana has no price, canvas table or body here, so it is named to the person and never called.
    if (!names.includes(REVIEWED_MODEL)) throw new Error('Gemini image model is unavailable.');
    options.onNewerModel?.(newerListedModel(names, /^gemini-nano-banana-(\d{1,3})(?:\.(\d{1,3}))?$/, REVIEWED_MODEL));
    return REVIEWED_MODEL;
  }
  async function status(signal: AbortSignal) {
    abortIfNeeded(signal);
    if (model === null) {
      if (pending === null) {
        const controller = new AbortController();
        const entry = { controller, waiters: 0, promise: Promise.resolve('') };
        entry.promise = resolveModel(controller.signal).then(value => {
          if (pending === entry && !controller.signal.aborted) model = value;
          return value;
        });
        pending = entry;
      }
      const entry = pending;
      entry.waiters++;
      try { await waitFor(entry.promise, signal); }
      finally {
        entry.waiters--;
        if (entry.waiters === 0) {
          if (model === null) entry.controller.abort();
          if (pending === entry) pending = null;
        }
      }
    }
    abortIfNeeded(signal);
    if (model === null) throw new Error('Gemini model catalog is unavailable.');
    return Object.freeze({ provider: 'gemini' as const, model, maxCostMicrosPerCall: cap, executionRevision });
  }
  async function imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult> {
      abortIfNeeded(signal);
      if (answered.replaced(imageModel)) throw replacedModel('notSent');
      if (request.reference !== undefined) throw new ImageServiceFailure('input', 'notSent', 'Original reference execution is not admitted.');
      if (request.approvedReference !== undefined && request.approvedReferences !== undefined) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
      const requestedApprovedReferences = approvedReferencesOf(request);
      if (request.approvedReferences !== undefined && (!Array.isArray(request.approvedReferences) || request.approvedReferences.length === 0 || request.approvedReferences.length > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount)) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
      if (requestedApprovedReferences.length > 0 && (!allowApprovedReference || selectedReference)) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
      if (request.approvedReferenceDigests !== undefined && (!Array.isArray(request.approvedReferenceDigests) || request.approvedReferenceDigests.length !== requestedApprovedReferences.length)) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference digests are not admitted.');
      if (request.samePhotoReference !== undefined && (!fullFrame && request.cropOnly !== true || request.mask === null || selectedReference || requestedApprovedReferences.length > 0 || request.approvedReferenceDigests !== undefined)) {
        throw new ImageServiceFailure('input', 'notSent', 'Gemini same-photo reference context is not admitted.');
      }
      // A graphic print (geminiGraphicPrint.ts) is the one crop-only call that carries the person's approved reference.
      const graphicPrint = isGeminiGraphicPrintRequest(request);
      if (graphicPrint && imageModel !== REVIEWED_MODEL) throw new ImageServiceFailure('input', 'notSent', 'A graphic print needs the tagged mask of the current image model.', undefined, 'invalid-input');
      if (!Number.isSafeInteger(request.maxCostMicros) || request.maxCostMicros < 1 || typeof request.prompt !== 'string' || !request.prompt.trim() || request.prompt.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) throw new ImageServiceFailure('input', 'notSent', 'Gemini image request is not admitted.');
      if ((request.quality !== undefined && (request.mask === null || request.quality !== 'low' && request.quality !== 'high'))
        || (request.cropOnly !== undefined && (request.cropOnly !== true || request.mask === null
          || selectedReference || requestedApprovedReferences.length > 0 && !graphicPrint))
        || (request.patchKind !== undefined && !isPaidPatchKind(request.patchKind))
        || (request.softZone !== undefined && (request.cropOnly !== true || request.mask === null
          || (request.patchKind !== 'remove' && request.patchKind !== 'clean-plate' && !graphicPrint)))) {
        throw new ImageServiceFailure('input', 'notSent', 'Crop scope or image quality is not admitted.', undefined, 'invalid-input');
      }
      const resolvedPatchKind = request.patchKind ?? detectPaidPatchKind(request.prompt);
      const reservedMicros = Math.min(cap, request.maxCostMicros);
      const cropOnly = request.cropOnly === true;
      const usesPaidPatch = cropOnly || resolvedPatchKind !== undefined;
      const thinkingLevel = graphicPrint ? 'minimal' as const : geminiThinkingLevelForPatchKind(resolvedPatchKind, cropOnly);
      // A focused carrier can still come from a full-photo request with references. Only explicit crop scope gets the regional price.
      const regionalLow = cropOnly && request.quality === 'low';
      if (fullFrame && (!request.imageService || request.imageService.provider !== 'gemini' || request.imageService.model !== imageModel || request.imageService.executionRevision !== executionRevision || request.imageService.maxCostMicrosPerCall !== cap)) throw new ImageServiceFailure('input', 'notSent', 'Gemini execution identity is not admitted.');
      const { source, mask, width, height, effectiveImageSize, boundMicros, publishedImagePriceMicros, canvas, focus, mapping, target, stillBound, x, y, selectedReferenceParts, preparedApprovedReferences, preparedSamePhotoReference, editBrief, softZone, hardMask } =
        await runWorkerRaster(signal, async () => {
          const source = decodeGeneralImagePixels(request.source);
          const mask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
          const { width, height } = request.source;
          if (!source || request.mask !== null && (!mask || request.mask.width !== width || request.mask.height !== height)) throw new ImageServiceFailure('input', 'notSent', 'Gemini image dimensions are unsupported.');
          const preparedSamePhotoReference = request.samePhotoReference !== undefined
            ? prepareSamePhotoReferenceForRequest(request, source, mask)
            : null;
          // The soft zone's protected parts (product, plaques, people) steer the crop so its edge never slices one in half.
          const softZoneRgba = request.softZone === undefined ? null : decodeGeminiSoftZone(request.softZone, width, height);
          const avoidBisectBoxes = softZoneRgba ? geminiPlaneComponentBoxes(softZoneRgba, width, height, 1, GEMINI_AVOID_BISECT_MIN_PIXELS) : undefined;
          const envelopePlan = fullFrame || cropOnly
            ? selectGeminiFullFramePlan(width, height, mask, request.prompt, regionalLow ? '1K' : imageSize, focusMode, imageModel, source, cropOnly, resolvedPatchKind, avoidBisectBoxes)
            : null;
          if (cropOnly && !envelopePlan?.focus) {
            throw new ImageServiceFailure('input', 'notSent', 'The edit cannot fit a crop at the provider’s resolution.', undefined, 'local-mask-required');
          }
          // The hard mask keeps the envelope's crop (its anchors and avoid-bisect placement), grown to 512 px a side with
          // real photo and sent at its own size; a crop it cannot take keeps the envelope unchanged.
          const graphicReferenceTokens = graphicPrint ? geminiGraphicReferenceTokens(request.approvedReference!.asset.width, request.approvedReference!.asset.height) : 0;
          const grownCrop = cropOnly && envelopePlan?.focus && resolvedPatchKind !== undefined && (graphicPrint || hardMaskKinds.has(resolvedPatchKind))
            && request.samePhotoReference === undefined
            ? planGeminiHardMaskWindow(envelopePlan.focus, source) : null;
          // Growing to 512 px a side can reach every edge of a small photo. That is the whole photo, not a crop of it.
          const hardCandidate = grownCrop && (grownCrop.width < width || grownCrop.height < height) ? grownCrop : null;
          // A native crop past one megapixel prices as the 2K image; when that bound exceeds this call's reservation (a 1K
          // regional hold) the envelope, which resamples to the 1K canvas, keeps the call instead of refusing it.
          const hardWindow = hardCandidate && (() => {
            const { width: w, height: h } = hardCandidate;
            const brief = graphicPrint ? request.prompt
              : paidPatchPrompt(request.prompt, { kind: resolvedPatchKind, width: w, height: h, frameEdges: focusWindowFrameCutSides(mask!, width, height, hardCandidate) });
            const price = geminiHardMaskImageSize(w, h) === '2K' ? geminiRegional2KCostBound : geminiRegionalLowCostBound;
            const bound = price(imageModel, w, h, geminiRegionalPromptBytes(w, h, brief, []) + graphicReferenceTokens, thinkingLevel, 0);
            if (bound === null || bound > reservedMicros) return false;
            if (graphicPrint) return true; // a print's outline is planned on the device and has no envelope form
            // A neighbour that touches the target, something the target wraps, or a cast shadow lying apart from it
            // would be cut or left behind by the mask: the envelope takes the call.
            const zonePlanes = softZoneRgba ? geminiSoftZonePlanes(Uint8Array.from(softZoneRgba), hardCandidate) : null; // the planes call zeroes its input
            const plane = geminiHardMaskPlane(cropGeminiFocusWindow(source, hardCandidate), cropGeminiFocusWindow(mask!, hardCandidate), w, h, zonePlanes, true);
            return !plane.neighbourOverlap && !plane.detachedShadow;
          })() ? hardCandidate : null;
          // A graphic print has no envelope form: without a tagged-mask window its hold covers, nothing is sent.
          if (graphicPrint && !hardWindow) {
            throw new ImageServiceFailure('billing', 'notSent', 'The graphic print does not fit a tagged-mask crop inside this call’s reservation.', undefined, hardCandidate ? 'allowance-insufficient' : 'local-mask-required');
          }
          const hardMask = hardWindow !== null;
          const fullPlan: GeminiFullFramePlan | null = hardWindow
            ? { imageSize: geminiHardMaskImageSize(hardWindow.width, hardWindow.height), canvas: { width: hardWindow.width, height: hardWindow.height, ratio: 'native' }, focus: hardWindow, mapping: hardWindow.mapping }
            : envelopePlan;
          const effectiveImageSize: '1K' | '2K' = fullPlan ? fullPlan.imageSize : (imageSize === '2K' ? '2K' : '1K');
          const canvas = fullPlan ? fullPlan.canvas : fullFrame ? null : canvasFor(width, height, effectiveImageSize, imageModel);
          if (!canvas) throw new ImageServiceFailure('input', 'notSent', 'Gemini image dimensions are unsupported.');
          const focus = fullPlan ? fullPlan.focus : null;
          const mapping = fullPlan ? fullPlan.mapping : null;
          const editBrief = graphicPrint ? request.prompt : usesPaidPatch
            ? paidPatchPrompt(request.prompt, { kind: resolvedPatchKind, width: canvas.width, height: canvas.height,
              ...(cropOnly && focus && mask ? { frameEdges: focusWindowFrameCutSides(mask, width, height, focus) } : {}) })
            : mapping
              ? geminiFullFrameInstruction(canvas.width, canvas.height, focus !== null, request.prompt)
              : `Edit the first image as requested while preserving its exact alignment. The image is centered on a transparent padded canvas. ${request.prompt}`;
          const priceRegional = effectiveImageSize === '2K' ? geminiRegional2KCostBound : geminiRegionalLowCostBound;
          const regionalExtraLabels = preparedSamePhotoReference ? [GEMINI_SAME_PHOTO_REFERENCE_LABEL] : [];
          const boundMicros = cropOnly
            ? priceRegional(
                imageModel,
                canvas.width,
                canvas.height,
                geminiRegionalPromptBytes(canvas.width, canvas.height, editBrief, regionalExtraLabels) + graphicReferenceTokens,
                thinkingLevel,
                preparedSamePhotoReference ? 1 : 0,
              )
            : geminiImageCostBound(imageModel, effectiveImageSize);
          const publishedImagePriceMicros = geminiImagePublishedPrice(imageModel, effectiveImageSize);
          if (boundMicros === null || publishedImagePriceMicros === null) {
            throw new ImageServiceFailure('billing', 'notSent', 'This image model has no reviewed price bound.');
          }
          const requiredMicros = cropOnly ? boundMicros : Math.max(boundMicros, fullFrameMinimum);
          if (requiredMicros > reservedMicros) {
            throw new ImageServiceFailure('billing', 'notSent', `This image request needs ${String(requiredMicros)} micro-dollars; the remaining allowance is ${String(reservedMicros)}.`, undefined, 'allowance-insufficient');
          }
          const target = focus ? { source: cropGeminiFocusWindow(source, focus), mask: cropGeminiFocusWindow(mask!, focus), width: focus.width, height: focus.height } : { source, mask, width, height };
          const softZone = softZoneRgba ? geminiSoftZonePlanes(softZoneRgba, focus) : null;
          const binding = fullFrame ? { taskId: request.taskId, intentEpoch: request.intentEpoch, prompt: request.prompt, patchKind: request.patchKind, maxCostMicros: request.maxCostMicros, referenceSource: request.reference?.source, approvedRefs: approvedReferenceSnapshot(request), approvedDigests: JSON.stringify(request.approvedReferenceDigests ?? null), samePhotoRef: samePhotoReferenceSnapshot(request), width, height, rgbaBase64: request.source.rgbaBase64, maskWidth: request.mask?.width ?? null, maskHeight: request.mask?.height ?? null, maskRgbaBase64: request.mask?.rgbaBase64 ?? null } : null;
          const stillBound = () => !binding || request.imageService?.provider === 'gemini' && request.imageService.model === imageModel && request.imageService.executionRevision === executionRevision && request.imageService.maxCostMicrosPerCall === cap && request.taskId === binding.taskId && request.intentEpoch === binding.intentEpoch && request.prompt === binding.prompt && request.patchKind === binding.patchKind && request.maxCostMicros === binding.maxCostMicros && request.reference?.source === binding.referenceSource && approvedReferenceSnapshot(request) === binding.approvedRefs && JSON.stringify(request.approvedReferenceDigests ?? null) === binding.approvedDigests && samePhotoReferenceSnapshot(request) === binding.samePhotoRef && request.source.width === binding.width && request.source.height === binding.height && request.source.rgbaBase64 === binding.rgbaBase64 && (request.mask?.width ?? null) === binding.maskWidth && (request.mask?.height ?? null) === binding.maskHeight && (request.mask?.rgbaBase64 ?? null) === binding.maskRgbaBase64;
          const x = mapping ? 0 : Math.floor((canvas.width - width) / 2), y = mapping ? 0 : Math.floor((canvas.height - height) / 2);
          const preparedApprovedReferences = requestedApprovedReferences.map((entry, index) =>
            prepareApprovedReferenceForRequest(entry, request, source, mask, request.approvedReferenceDigests?.[index]),
          );
          let selectedReferenceParts: readonly Readonly<{ type: string; text?: string; mime_type?: string; data?: string }>[] = [];
          if (selectedReference) {
            try { selectedReferenceParts = geminiSelectedReferenceParts(selectedReference, request.source, source, mask, request.taskId, request.intentEpoch); }
            catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference target binding is not admitted.'); }
          } else if (preparedSamePhotoReference) {
            try { selectedReferenceParts = geminiSelectedReferenceParts(preparedSamePhotoReference, request.source, source, mask, request.taskId, request.intentEpoch); }
            catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini same-photo reference target binding is not admitted.'); }
          } else if (preparedApprovedReferences.length > 0) {
            try {
              selectedReferenceParts = preparedApprovedReferences.flatMap(prepared =>
                geminiSelectedReferenceParts(prepared, request.source, source, mask, request.taskId, request.intentEpoch),
              );
            } catch {
              throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference target binding is not admitted.');
            }
          }
          return { source, mask, width, height, effectiveImageSize, boundMicros, publishedImagePriceMicros, canvas, focus, mapping, target, stillBound, x, y, selectedReferenceParts, preparedApprovedReferences, preparedSamePhotoReference, editBrief, softZone, hardMask };
        }).catch(error => {
          if (error instanceof PaidPatchSubjectError) throw new ImageServiceFailure('input', 'notSent', error.message, undefined, 'invalid-input');
          throw error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'notSent');
        });
      let model: string;
      try { ({ model } = await status(signal)); }
      catch { throw new ImageServiceFailure('model-unavailable', 'notSent'); }
      if (!stillBound()) throw new ImageServiceFailure('input', 'notSent', 'Gemini full-frame target binding changed.');
      const { preparedSource, body, hardMaskFacts } = await runWorkerRaster(signal, () => {
        if (!stillBound()) throw new ImageServiceFailure('input', 'notSent', 'Gemini image target binding changed.');
        const preparedSource = mapping ? prepareGeminiFullFrame(target.source, mapping) : pad(source, width, height, canvas, x, y);
        if (hardMask && graphicPrint) {
          // The outline exactly as planned on the device, then the person's graphic as the one untagged reference.
          const plane = geminiGraphicMaskPlane(target.mask!, target.width, target.height);
          const graphicPng = geminiGraphicReferencePng(request.approvedReference!.asset);
          if (plane.editablePixels === 0 || !graphicPng || selectedReferenceParts.length === 0) throw new ImageServiceFailure('input', 'notSent', 'The graphic print has no outline or graphic to send.', undefined, 'invalid-input');
          const png = (data: Uint8Array) => Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data })).toString('base64');
          const input = geminiGraphicPrintInput({ basePngBase64: png(preparedSource), maskPngBase64: png(plane.rgba), graphicPngBase64: graphicPng, prompt: editBrief });
          plane.rgba.fill(0);
          abortIfNeeded(signal);
          const body = JSON.stringify({ model, input, store: false, tools: [], generation_config: { thinking_level: thinkingLevel, tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/png', image_size: effectiveImageSize, background: 'opaque' } });
          return { preparedSource, body, hardMaskFacts: { regionalHardMask: 1, hardMaskShadowPixels: 0, hardMaskNeighbourPixels: 0 } };
        }
        if (hardMask) {
          // Tagged base (lossless, native size) and tagged binary mask; the reply is a PNG at the base's own dimensions.
          const plane = geminiHardMaskPlane(target.source, target.mask!, target.width, target.height, softZone, true);
          if (plane.editablePixels === 0) throw new ImageServiceFailure('input', 'notSent', 'The hard mask has no editable pixels.', undefined, 'invalid-input');
          const png = (data: Uint8Array) => Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data })).toString('base64');
          const maskPng = png(plane.rgba);
          plane.rgba.fill(0);
          abortIfNeeded(signal);
          const body = geminiHardMaskRequestBody({ model, width: canvas.width, height: canvas.height, basePngBase64: png(preparedSource), maskPngBase64: maskPng,
            prompt: editBrief, patchKind: resolvedPatchKind, thinkingLevel, imageSize: effectiveImageSize });
          return { preparedSource, body, hardMaskFacts: { regionalHardMask: 1, hardMaskShadowPixels: plane.shadowPixels, hardMaskNeighbourPixels: plane.neighbourPixels } };
        }
        const preparedMask = mask ? (mapping ? prepareGeminiFullFrameMask(target.mask!, mapping) : maskGuide(mask, width, height, canvas, x, y)) : null;
        // Regional crops travel as JPEG q=92 (Gemini answers in JPEG; the device re-registers and pixel-locks the reply).
        // A single unambiguous removal, clean plate or harmonise drops the black/white mask image and names the area instead.
        const regionalJpeg = cropOnly && usesPaidPatch ? geminiRegionalSourceJpeg(preparedSource, canvas.width, canvas.height) : null;
        const context = [...selectedReferenceParts];
        // A donor or reference image keeps the mask so the edit target stays unambiguous among several images.
        // The gate reads the mask that would be sent; with a soft zone its core only places the brief's location word.
        const maskFreeBrief = !(cropOnly && usesPaidPatch && preparedMask && regionalMaskImage === 'auto' && context.length === 0)
          || geminiRegionalMaskImageNeeded(resolvedPatchKind, preparedMask, canvas.width, canvas.height, 0) ? null
          : (() => {
            const coreBox = softZone ? geminiRegionalCoreBox(softZone.core, target.width, target.height) : null;
            if (coreBox) return geminiMaskFreeBrief(editBrief, coreBox, target.width, target.height);
            const box = geminiRegionalMaskTarget(preparedMask, canvas.width, canvas.height, 0).box;
            return box ? geminiMaskFreeBrief(editBrief, box, canvas.width, canvas.height) : null;
          })();
        const sourceImage = regionalJpeg ?? Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data: preparedSource })).toString('base64');
        const maskPngBase64 = preparedMask && maskFreeBrief === null
          ? Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data: preparedMask })).toString('base64')
          : null;
        // Untyped edits retain their pinned wire format. A focused untyped edit is still a full-photo request.
        const input = usesPaidPatch ? geminiEditInput({
          width: canvas.width, height: canvas.height, focused: focus !== null,
          sourcePngBase64: sourceImage, ...(regionalJpeg ? { sourceMimeType: 'image/jpeg' as const } : {}), maskPngBase64, context, prompt: maskFreeBrief ?? editBrief,
          patchKind: resolvedPatchKind, regionalDefault: cropOnly,
        }) : [
          { type: 'text', text: editBrief },
          { type: 'image', mime_type: 'image/png', data: sourceImage },
          ...(maskPngBase64 === null ? [] : [
            { type: 'text', text: 'The following image is an edit mask: white marks editable areas and black marks protected areas. It is not an image to add to the result.' },
            { type: 'image', mime_type: 'image/png', data: maskPngBase64 },
          ]),
          ...context,
        ];
        abortIfNeeded(signal);
        const body = JSON.stringify({ model, input, store: false, tools: [], generation_config: { ...(sendsOutputCap ? { max_output_tokens: cropOnly ? GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS : GEMINI_IMAGE_MAX_OUTPUT_TOKENS } : {}), thinking_level: thinkingLevel, tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: canvas.ratio, image_size: effectiveImageSize } });
        return { preparedSource, body, hardMaskFacts: null };
      }).catch(error => { throw error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'notSent'); });
      if ((selectedReference || preparedApprovedReferences.length > 0 || preparedSamePhotoReference !== null) && Buffer.byteLength(body, 'utf8') > GEMINI_IMAGE_REFERENCE_MAX_REQUEST_BYTES) throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference request exceeded its byte limit.');
      // Give the edit socket's disconnect a turn before consuming the reference admission or starting the POST.
      await setImmediate();
      if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
      if (!stillBound()) throw new ImageServiceFailure('input', 'notSent', 'Gemini image target binding changed.');
      const markPosted = await admitImageRequest(INTERACTIONS, body);
      reportImageDispatchSize(canvas.width, canvas.height);
      await recordImageEscalation({
        recipient: INTERACTIONS, model, executionRevision, requestBytes: Buffer.byteLength(body, 'utf8'), quotedMicros: boundMicros,
        crop: focus ? { x: focus.x, y: focus.y, width: focus.width, height: focus.height }
          : { x: 0, y: 0, width, height },
      }, signal);
      if (signal.aborted || !stillBound()) throw new ImageServiceFailure('input', 'notSent');
      const disclosure = {
        scope: focus ? 'crop' as const : 'full-frame' as const,
        ...(focus ? { cropRect: { x: focus.x, y: focus.y, width: focus.width, height: focus.height } } : {}),
        referenceCount: [...selectedReferenceParts].filter(part => part.type === 'image').length,
        outboundBytes: Buffer.byteLength(body),
      };
      const pricingReceipt: GeneralImageImageReceipt = Object.freeze({ chargedMicros: boundMicros, costStatus: 'upper-bound', reservedMicros, disclosure });
      try { await archivePaidProviderInputs(body); }
      catch { throw new ImageServiceFailure('input', 'notSent', 'The evaluator could not archive the image input.'); }
      if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
      if (answered.replaced(model)) throw replacedModel('notSent');
      markPosted();
      reportImageUploadStarting();
      const upstreamAbort = new AbortController();
      const timeoutTimer = setTimeout(() => { upstreamAbort.abort(); }, Math.min(requestTimeoutMs, cropOnly ? 90_000 : Infinity));
      timeoutTimer.unref?.();
      let response: Response;
      let payload: unknown;
      try {
        try {
          response = await fetcher(INTERACTIONS, { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': INTERACTIONS_API_REVISION }, redirect: 'error', signal: upstreamAbort.signal,
            body });
        } catch {
          throw new ImageServiceFailure('unknown', 'unknown', 'Image service did not reply.');
        }
        if (!response.ok) {
          const { payload: errorPayload, rawText: errorRawText } = await boundedErrorBodyAllowNonOk(response, MAX_CATALOG_BYTES, upstreamAbort.signal);
          const errorUsage = isRecord(errorPayload)
            ? (errorPayload.usage ?? (isRecord(errorPayload.error) ? errorPayload.error.usage : undefined))
            : undefined;
          if (isRecord(errorPayload)) answered.record(model, errorPayload.model);
          const modelMatches = !isRecord(errorPayload) || errorPayload.model === undefined || isAnsweredAsModel(model, errorPayload.model);
          const errorActual = modelMatches ? geminiImageActualCost(model, errorUsage, effectiveImageSize) : null;
          const invalidErrorUsage = errorUsage !== undefined && errorActual === null;
          const baseFailure = imageFailureForStatus(response.status);
          // Google Gemini API billing documentation (https://ai.google.dev/gemini-api/docs/billing):
          // "If your request fails with a 400 or 500 error, you won't be charged for the tokens used.
          // However, the request will still count against your quota."
          // Only when no usage (and no malformed usage) is present and no image was returned do we settle
          // at $0 (for documented 400/5xx errors) or at the published single-image price (for other non-OK errors).
          const documentedNotBilled = cropOnly
            ? response.status >= 400 && response.status <= 599
            : !errorActual && !invalidErrorUsage && (response.status === 400 || (response.status >= 500 && response.status <= 599));
          const upstreamFailure = documentedNotBilled
            ? extractGeminiUpstreamFailure(response.status, errorPayload, errorRawText, [key])
            : undefined;
          const errorReceipt: GeneralImageImageReceipt = errorActual && !documentedNotBilled
            ? { ...errorActual, costStatus: 'actual', reservedMicros, disclosure }
            : invalidErrorUsage && !documentedNotBilled
              ? pricingReceipt
              : documentedNotBilled
                ? Object.freeze({
                    chargedMicros: 0,
                    costStatus: 'reported' as const,
                    reservedMicros,
                    disclosure,
                    usageStatus: 'not-billed-provider-docs' as const,
                    ...(upstreamFailure ? { upstreamFailure } : {}),
                  })
                : Object.freeze({ chargedMicros: publishedImagePriceMicros, costStatus: 'upper-bound' as const, reservedMicros, disclosure, usageStatus: 'estimated-failed-no-image' as const });
          const errEvidence: AdapterSettlementEvidence = {
            quoteMicros: boundMicros,
            ...(errorActual && !documentedNotBilled
              ? { reportedUsage: { ...errorActual, costStatus: 'actual' as const } }
              : invalidErrorUsage && !documentedNotBilled
                ? { invalidUsageFlag: true }
                : {
                    failedWithoutImage: true,
                    failedNoImageEstimateMicros: publishedImagePriceMicros,
                    ...(documentedNotBilled ? { notBilledPerProviderDocs: true } : {}),
                    ...(documentedNotBilled && upstreamFailure ? { upstreamFailure } : {}),
                    invalidUsageFlag: false,
                  }),
          };
          const error = isRecord(errorPayload) && isRecord(errorPayload.error) ? errorPayload.error : null;
          const code = error?.code;
          const generationBlocked = typeof code === 'string' && GEMINI_GENERATION_BLOCK_CODES.has(code);
          const failure = new ImageServiceFailure(generationBlocked ? 'content' : baseFailure.kind, 'sent', baseFailure.message, undefined, undefined, errorReceipt);
          if (response.status === 429 && (code === 'quota_exceeded' || typeof code !== 'string' && error?.status === 'RESOURCE_EXHAUSTED')) markImageQuotaRefusal(failure);
          await archivePaidProviderResponse(errorPayload).catch(() => undefined);
          throw attachAdapterSettlementEvidence(failure, errEvidence);
        }
        try {
          payload = await boundedJson(response, MAX_RESPONSE_BYTES, true, upstreamAbort.signal);
        } catch (error) {
          if (upstreamAbort.signal.aborted) throw new ImageServiceFailure('unknown', 'unknown', 'Image service did not reply.');
          abortIfNeeded(signal);
          if (error instanceof ImageServiceFailure && error.dispatch === 'sent' && !error.receipt) {
            throw attachAdapterSettlementEvidence(
              new ImageServiceFailure(error.kind, error.dispatch, error.message, error.diagnostic, error.reason, pricingReceipt),
              { quoteMicros: boundMicros, invalidUsageFlag: false },
            );
          }
          throw error;
        }
      } finally {
        clearTimeout(timeoutTimer);
      }
      const rawPayloadUsage = isRecord(payload) ? payload.usage : undefined;
      const payloadHasImage = geminiPayloadContainsImage(payload);
      const modelMatches = isRecord(payload) && isAnsweredAsModel(model, payload.model);
      const redirected = isRecord(payload) && answered.record(model, payload.model);
      const imageActual = modelMatches ? geminiImageActualCost(model, rawPayloadUsage, effectiveImageSize) : null;
      // HTTP 200 replies without an image are still billed by Google for input + output/thought tokens; settle from
      // reported usage when valid, and fail closed to the upper-bound quote on cropOnly (never $0) when missing/malformed.
      const noImageActual = !payloadHasImage && modelMatches && imageActual === null
        ? geminiNoImageActualCost(model, rawPayloadUsage)
        : null;
      // Totals that parse without a valid breakdown settle at the larger of their conservative price and the quote, as actual.
      const totalsOnly = imageActual === null && noImageActual === null && modelMatches ? geminiTotalsOnlyCost(model, rawPayloadUsage) : null;
      const actual = imageActual ?? noImageActual ?? (totalsOnly ? { ...totalsOnly, chargedMicros: Math.max(totalsOnly.chargedMicros, boundMicros) } : null);
      const invalidUsage = rawPayloadUsage !== undefined && actual === null;
      // On full-frame calls, HTTP 200 with NO image and NO usage settles at the published single-image price (estimated).
      // Crop-only calls stay fail-closed at the regional upper-bound quote whenever usage is missing or malformed.
      const noImageFailure = !redirected && !cropOnly && !actual && !invalidUsage && !payloadHasImage;
      const receipt: GeneralImageImageReceipt = actual
        ? { ...actual, costStatus: 'actual' as const, reservedMicros, disclosure }
        : noImageFailure
          ? Object.freeze({ chargedMicros: publishedImagePriceMicros, costStatus: 'upper-bound' as const, reservedMicros, disclosure, usageStatus: 'estimated-failed-no-image' as const })
          : pricingReceipt;
      const settlementEvidence: AdapterSettlementEvidence = {
        quoteMicros: boundMicros,
        ...(actual
          ? { reportedUsage: { ...actual, costStatus: 'actual' as const } }
          : noImageFailure
            ? { failedWithoutImage: true, failedNoImageEstimateMicros: publishedImagePriceMicros, invalidUsageFlag: false }
            : { invalidUsageFlag: invalidUsage }),
      };
      const stoppedFailure = () => attachAdapterSettlementEvidence(
        new ImageServiceFailure('unknown', 'sent', 'Image edit stopped after dispatch; usage settled.', undefined, undefined, receipt),
        settlementEvidence,
      );
      const wrapPostResponseError = (error: unknown): ImageServiceFailure => {
        if (signal.aborted) return stoppedFailure();
        if (error instanceof GeminiJpegDecodeFailure) {
          return attachAdapterSettlementEvidence(responseFailure('image-decode', receipt), settlementEvidence);
        }
        if (error instanceof ImageServiceFailure) {
          const withReceipt = error.receipt && error.dispatch === 'sent'
            ? error
            : new ImageServiceFailure(error.kind, 'sent', error.message, error.diagnostic, error.reason, error.receipt ?? receipt);
          return attachAdapterSettlementEvidence(withReceipt, settlementEvidence);
        }
        return attachAdapterSettlementEvidence(
          new ImageServiceFailure('unknown', 'sent', error instanceof Error ? error.message : 'Image edit post-processing failed.', undefined, undefined, receipt),
          settlementEvidence,
        );
      };
      try { await archivePaidProviderResponse(payload); }
      catch (error) { throw wrapPostResponseError(error); }
      // An already-sent Gemini call cannot be cancelled upstream; settle reported usage (or request pricing bound) and discard pixels.
      if (signal.aborted) throw stoppedFailure();
      const bindingFailure = () => attachAdapterSettlementEvidence(
        new ImageServiceFailure('invalid', 'sent', fullFrame ? 'Gemini full-frame target binding changed.' : 'Gemini original detail target binding changed.', undefined, undefined, receipt),
        settlementEvidence,
      );
      if (redirected) throw attachAdapterSettlementEvidence(replacedModel('sent', responseFailure('response-envelope', undefined, summarizeGeminiResponseEnvelope(payload, model)).diagnostic, receipt), settlementEvidence);
      if (!stillBound()) throw bindingFailure();
      // Once usage is parsed from the provider response, Stop or any local decode/post-processing failure
      // must still settle that parsed receipt and evidence instead of falling back to an unconfirmed hold.
      const diagnostics = paidCarrierDiagnostics();
      try {
        return await runWorkerRaster(signal, async () => {
          const regionalPatch = cropOnly ? true : undefined;
          const returned = imageBytes(payload, model, canvas, receipt, regionalPatch && !hardMask ? mapping : null, imageModel, hardMask);
          const returnMapping = returned.alternateMapping ?? mapping;
          const decoded = hardMask
            ? await decodeGeminiPng(returned.bytes, returned.width, returned.height)
            : await decodeGeminiJpeg(returned.bytes, returned.width, returned.height, signal,
              returned.alternateMapping ? '1K' : effectiveImageSize);
          let registrationReference: Uint8Array | null = null;
          try {
            if (signal.aborted) throw stoppedFailure();
            if (graphicPrint) {
              // Reply inside the outline, source bytes everywhere else; a print that outgrew its outline is refused (and charged).
              if (!focus || !softZone || target.mask === null) throw new ImageServiceFailure('invalid', 'sent', 'The graphic print lost its outline.', undefined, undefined, receipt);
              const print = composeGeminiGraphicPrint({ source: target.source, reply: decoded, mask: target.mask, ink: softZone.core, width: target.width, height: target.height });
              if (print.spilled || !print.window) {
                throw new ImageServiceFailure('invalid', 'sent', 'The print came back larger than its outline.', undefined, 'boundary-spill-rejected', receipt);
              }
              const placed = placeGeminiGraphicWindow(source, width, print.window, focus);
              print.window.fill(0);
              const pixels = encodeGeneralImagePixels(width, height, placed);
              placed.fill(0);
              if (!pixels) throw new ImageServiceFailure('invalid', 'sent', 'Gemini returned invalid pixel data.', undefined, undefined, receipt);
              const measurements = capPaidCarrierMeasurements({ sourceWidth: width, sourceHeight: height, carrierWidth: canvas.width, carrierHeight: canvas.height,
                providerOutputWidth: returned.width, providerOutputHeight: returned.height, ...geminiFocusWindowMeasurements(focus), cropWidth: focus.width, cropHeight: focus.height,
                providerPayloadBytes: Buffer.byteLength(body), ...hardMaskFacts, graphicOutsideInk: print.outsideInk, graphicWrittenPixels: print.writtenPixels });
              return attachAdapterSettlementEvidence({
                pixels, summary: 'External image-edit candidate received. The graphic print was kept inside its outline.', measurements,
                ...(actual ? { ...actual, costStatus: 'actual' as const, reservedMicros, disclosure } : { chargedMicros: boundMicros, costStatus: 'upper-bound' as const, disclosure }),
              } satisfies GeneralImageServiceResult, settlementEvidence);
            }
            if (regionalPatch) {
              const expected = returned.alternateMapping ? prepareGeminiFullFrame(target.source, returned.alternateMapping) : preparedSource;
              try {
                assertSourceFrame(decoded, expected, returned.width, returned.height, { width: returned.width, x: 0, y: 0 });
              } finally {
                if (expected !== preparedSource) expected.fill(0);
              }
            }
            // Every carrier re-renders through the model and JPEG: global translation/scale registration aligns the carrier
            // in one resampling pass against the identically transported source before drift calibration and detail recovery.
            const transportResampled = mapping !== null && (mapping.sourceWidth !== mapping.carrierWidth || mapping.sourceHeight !== mapping.carrierHeight);
            if (target.mask !== null && transportResampled) {
              registrationReference = mapGeminiFullFrame(preparedSource, mapping);
            }
            // Read only here, after the reply: everything above is built from the mask and the soft zone, as without it.
            const pasteZone = sentPasteZone(request.pasteZone, focus), writeZone = pasteZone ?? softZone;
            const paste = pasteBackArea({ mask, target, focus, width }, writeZone?.paste);
            const carrierRegistration = target.mask !== null
              ? registerGeminiCarrierFrame({
                  candidate: decoded,
                  candidateWidth: returned.width,
                  candidateHeight: returned.height,
                  reference: registrationReference ?? target.source,
                  mask: target.mask,
                  targetWidth: target.width,
                  targetHeight: target.height,
                  mapping: returnMapping,
                  padX: x,
                  padY: y,
                  requireFarAgreement: regionalPatch,
                })
              : null;
            const frame = carrierRegistration
              ? carrierRegistration.pixels
              : (returnMapping ? mapGeminiFullFrame(decoded, returnMapping) : carrierWindow(decoded, width, height, canvas, x, y));
            const targetRects = gateMode === 'report' ? requestTargetRects(request) : null;
            const checkTrace: Record<string, number | string> | undefined = diagnostics ? {} : undefined;
            if (diagnostics) {
              diagnostics.plane('target-source', target.width, target.height, target.source);
              if (target.mask) diagnostics.plane('target-mask', target.width, target.height, target.mask);
              diagnostics.plane('frame', target.width, target.height, frame);
              if (registrationReference) diagnostics.plane('registration-reference', target.width, target.height, registrationReference);
            }
            const recordChecks = (outcome: string) => diagnostics?.checks({
              outcome, patchKind: resolvedPatchKind ?? null, regionalPatch: Boolean(regionalPatch), focus: focus ? { x: focus.x, y: focus.y, width: focus.width, height: focus.height } : null,
              carrierRegistration: carrierRegistration ? { ...carrierRegistration, pixels: undefined } : null, checks: checkTrace,
            });
            let composed: ReturnType<typeof composePaidCarrierResult>;
            try {
              composed = composePaidCarrierResult({
              frame, source, mask: paste.mask, width, height, target: paste.target, focus, fullFrame: mapping !== null, gateMode, targetRects, taskRegions, prompt: request.prompt, ...(resolvedPatchKind ? { patchKind: resolvedPatchKind } : {}), driftMode: options.driftMode, regionalPatch,
              registrationReference,
              carrierRegistration,
              checkpoint: () => { if (signal.aborted) throw stoppedFailure(); if (!stillBound()) throw bindingFailure(); },
              ...(writeZone ? { softZone: writeZone } : {}),
              ...(pasteZone ? { follow: pasteZone.follow } : {}),
              ...(checkTrace ? { checkTrace } : {}),
            });
            } catch (error) {
              recordChecks(error instanceof Error ? error.message : 'failed');
              throw error;
            }
            recordChecks('accepted');
            const output = composed.pixels;
            const pixels = encodeGeneralImagePixels(width, height, output);
            if (!pixels) {
              throw attachAdapterSettlementEvidence(
                new ImageServiceFailure('invalid', 'sent', 'Gemini returned invalid pixel data.', undefined, undefined, receipt),
                settlementEvidence,
              );
            }
            // Carrier coverage describes the input transport, never proof that the model preserves registration.
            // The result protocol admits 32 measurements (best-of then keeps its own only while they fit); the provenance and the
            // gate's verdict and strong tier are reserved, and the gate's other metrics come last, so its evidence-tier ones drop first.
            const measurements = capPaidCarrierMeasurements({ sourceWidth: width, sourceHeight: height, carrierWidth: canvas.width, carrierHeight: canvas.height,
              carrierSourceX: x, carrierSourceY: y, carrierSourceAreaFraction: width * height / (canvas.width * canvas.height),
              providerOutputWidth: returned.width, providerOutputHeight: returned.height, transportResampled: 0,
              ...(focus ? { ...geminiFocusWindowMeasurements(focus), cropWidth: focus.width, cropHeight: focus.height } : mapping ? geminiFrameMappingMeasurements(mapping) : {}), ...(regionalPatch ? { providerPayloadBytes: Buffer.byteLength(body) } : {}), ...hardMaskFacts, ...pasteZoneFacts(request.pasteZone), ...composed.measurements });
            const result: GeneralImageServiceResult = {
              pixels,
              summary: composed.facts ? `External image-edit candidate received. ${composed.facts}` : 'External image-edit candidate received.',
              measurements,
              ...(actual ? { ...actual, costStatus: 'actual' as const, reservedMicros, disclosure } : { chargedMicros: boundMicros, costStatus: 'upper-bound' as const, disclosure }),
            };
            return attachAdapterSettlementEvidence(result, settlementEvidence);
          } finally {
            decoded.fill(0);
            registrationReference?.fill(0);
            if (focus) { target.source.fill(0); target.mask?.fill(0); }
          }
        });
      } catch (error) {
        throw wrapPostResponseError(error);
      } finally {
        preparedSource.fill(0);
        await diagnostics?.flush();
      }
  }
  return Object.freeze({
    status,
    imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal) => imageEdit(request, signal),
  });
}
