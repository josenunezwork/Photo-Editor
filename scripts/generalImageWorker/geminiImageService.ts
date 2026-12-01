import { runWorkerRaster } from './computePool';
import { GEMINI_IMAGE_MAX_OUTPUT_TOKENS, geminiImageActualCost, geminiImageCostBound, geminiImagePublishedPrice } from './imagePrices';
import { createHash, randomBytes } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS, type GeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceTypes';
import { resolveOriginalReferenceCall, consumeOriginalReferenceSend, type OriginalReferenceCall } from './originalReferenceBinding';
import { GEMINI_SELECTED_REFERENCE_ROLE, GEMINI_SELECTED_REFERENCE_SHARING, prepareGeminiSelectedReference, geminiSelectedReferenceParts, type GeminiSelectedReferenceContext, type PreparedGeminiSelectedReference } from './geminiSelectedReferenceContext';
import { GEMINI_PASTE_FEATHER_PIXELS, createGeminiFrameMapping, prepareGeminiFullFrame, prepareGeminiFullFrameMask, mapGeminiFullFrame, pasteGeminiFullFrame, geminiFrameMappingMeasurements, planGeminiFocusWindow, cropGeminiFocusWindow, pasteGeminiFocusWindow, geminiFocusWindowMeasurements, registerGeminiCarrierFrame, type GeminiFocusWindow, type GeminiFrameMapping } from './geminiFrameMapping';
import { alignCandidateToSourceOutsideMask, detectBoundarySpillDiscontinuity, inwardFeatherWeights, REGISTRATION_MAX_TEXTURED_RESIDUAL, verifyCandidatePixelLock } from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { correctGenerativeDrift, GENERATIVE_DRIFT_RING_LIMITS } from './generativeDriftCorrection';
import { generativePreservationMode, restoreGenerativeDetail } from './generativeDetailRestoration';
import { parsePromptTargetBoxes, requestTargetRects, selectiveTargetBoxes } from './targetBoxes';
import { allowedFromBoxes, buildCollateralRegions, collateralGateFact, evaluateCollateralGate, type CollateralGateReport, type CollateralRegions } from './collateralGate';
import { guardGenerativeDetail } from './localDetailGuard';
import { prepareGeminiOriginalDetail, geminiOriginalDetailParts, type GeminiOriginalDetailContext, type PreparedGeminiOriginalDetail } from './geminiImageContext';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, type GeneralImageImageResponseDiagnostic } from '@/lib/automation/generalImage/errors';
import { ImageServiceFailure, imageFailureForStatus, markImageQuotaRefusal } from './imageServiceFailure';
import { attachAdapterSettlementEvidence, type AdapterSettlementEvidence } from './paidImageCall';
import { IMAGE_ESCALATION_RECIPIENTS, recordImageEscalation } from './imageEscalationReceipt';
/** Node-only, fixed-recipient image editing; source and mask remain task-bound. */
import { Buffer } from 'node:buffer';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodeGeminiJpeg, readGeminiJpegGeometry, GeminiJpegDecodeFailure } from './geminiJpegDecode';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { approvedReferencesOf, GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS } from '@/lib/automation/generalImage/approvedReferences';
import {
  GENERAL_IMAGE_UPSTREAM_FAILURE_MESSAGE_MAX_CHARS,
  parseGeneralImageUpstreamFailureReason,
  sanitizeGeneralImageUpstreamFailureText,
} from '@/lib/automation/generalImage/imageReceipt';
import { GENERAL_IMAGE_LIMITS, type GeneralImageApprovedReference, type GeneralImageImageReceipt, type GeneralImageInspectionRect, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageUpstreamFailureReason } from '@/lib/automation/generalImage/types';

const CATALOG = 'https://generativelanguage.googleapis.com/v1/models';
// Stable Interactions rejects image input. The beta endpoint supports the inline image and the steps response.
const INTERACTIONS = IMAGE_ESCALATION_RECIPIENTS.gemini;
const INTERACTIONS_API_REVISION = '2026-05-20';
const GEMINI_GENERATION_BLOCK_CODES = new Set([
  'safety', 'recitation', 'language', 'prohibited_content', 'spii', 'blocklist',
  'image_safety', 'image_prohibited_content', 'image_recitation', 'image_other', 'content_blocked',
]);
const REVIEWED_MODEL = 'gemini-nano-banana-2.1';
/** Opt-in Nano Banana 2 Lite: 1K only, its own revision suffix, hold and usage pricing. The default stays REVIEWED_MODEL. */
export const GEMINI_IMAGE_LITE_MODEL = 'gemini-3.1-flash-lite-image';
export type GeminiImageModel = typeof REVIEWED_MODEL | typeof GEMINI_IMAGE_LITE_MODEL;
export const GEMINI_IMAGE_LITE_REVISION_SUFFIX = '-lite-v1';
export const GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS = 300_000;
const LITE_RATIOS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']);
export const GEMINI_IMAGE_EXECUTION_REVISION = 'gemini-image-jpeg-v4';
export const GEMINI_IMAGE_ORIGINAL_DETAIL_EXECUTION_REVISION = 'gemini-image-jpeg-original-detail-v3';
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
export const GEMINI_IMAGE_ORIGINAL_REFERENCE_EXECUTION_REVISION = 'gemini-image-jpeg-original-reference-v3';
export const GEMINI_IMAGE_ORIGINAL_REFERENCE_2K_EXECUTION_REVISION = 'gemini-image-jpeg-original-reference-2k-v3';
export const GEMINI_IMAGE_REFERENCE_MAX_REQUEST_BYTES = 48 * 1024 * 1024;
// Google documents 131,072 input and 32,768 output tokens; pricing those at $1.50 and $30 per million,
// plus 32,768 separately billed thought tokens at $7.50 per million and one 2K image at $0.0504,
// remains below $1.50. See the model and pricing pages:
// https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-2.1
// https://ai.google.dev/gemini-api/docs/pricing
export const GEMINI_IMAGE_MIN_RESERVATION_MICROS = 1_500_000;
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

export interface GeminiImageServiceOptions {
  readonly apiKey: string;
  /** '1K' (default), '2K', or 'auto' (full-frame only: chooses 2K when padded focus crop or frame exceeds 1024 px or upscale detail is requested). */
  readonly imageSize?: '1K' | '2K' | 'auto';
  readonly maxCostMicrosPerCall: number;
  /** Omitted = 'gemini-nano-banana-2.1' with unchanged bodies; the Lite model is an explicit opt-in. */
  readonly model?: GeminiImageModel;
  readonly fetcher?: typeof fetch;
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
}
/** Per-task object masks, one byte (or RGBA alpha) per native pixel, nonzero = inside. */
export interface GeminiTaskRegions {
  readonly width: number;
  readonly height: number;
  readonly products: readonly Uint8Array[];
  readonly people: readonly Uint8Array[];
  readonly props: readonly Uint8Array[];
  readonly recolor: boolean;
  /** Recolor targets and background-person targets: allowed area for the gate only, never protected. */
  readonly targets?: readonly Uint8Array[];
  readonly backgroundTargets?: readonly Uint8Array[];
  /**
   * True for hand-prompted calibration masks a live task would not have (measurement taskRegionsOracle=1), so a wave run
   * with them is identifiable as an upper bound.
   */
  readonly oracle: boolean;
}
function taskRegionsFit(regions: GeminiTaskRegions, width: number, height: number): boolean {
  const pixels = width * height, fits = (masks: unknown) => masks === undefined || Array.isArray(masks) && masks.every(mask => mask instanceof Uint8Array && (mask.length === pixels || mask.length === pixels * 4));
  return isRecord(regions) && regions.width === width && regions.height === height && [regions.products, regions.people, regions.props].every(masks => Array.isArray(masks) && fits(masks)) && fits(regions.targets) && fits(regions.backgroundTargets);
}
const MAX_MEASUREMENTS = 32;
/**
 * Measurements a capped record always keeps when present: the oracle-region provenance and the gate's verdict and strong
 * tier. Base, frame-mapping, drift and detail keys alone reach about 30 on real calls, so an end slice dropped every
 * collateral_* metric. The smear lens's collateral_s_smear and collateral_g_edge_shift are reserved too, so a new key is
 * never silently cut.
 */
const RESERVED_MEASUREMENTS: readonly string[] = Object.freeze(['taskRegionsOracle', 'taskRegionsMismatch', 'collateralFlagged', 'collateralGateSkipped', 'collateralAllowedRegionsOnly', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max', 'collateral_s_smear', 'collateral_g_edge_shift', 'registrationShiftX', 'registrationShiftY', 'registrationScale']);

/** At most `max` measurements in their original order: the reserved keys present, then the others first come first kept. */
export function capGeminiMeasurements(measurements: Readonly<Record<string, number>>, max = MAX_MEASUREMENTS): Record<string, number> {
  const entries = Object.entries(measurements);
  if (entries.length <= max) return Object.fromEntries(entries);
  const reserved = new Set(RESERVED_MEASUREMENTS.filter(key => key in measurements).slice(0, max));
  let room = max - reserved.size;
  return Object.fromEntries(entries.filter(([key]) => reserved.has(key) || room-- > 0));
}
export interface GeminiImageService {
  status(signal: AbortSignal): Promise<Readonly<{ provider: 'gemini'; model: string; maxCostMicrosPerCall: number; executionRevision: string }>>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
  originalReferenceCapability?(): GeneralImageOriginalReferenceCapability;
  imageEditWithOriginalReference?(request: GeneralImageServiceRequest, signal: AbortSignal, reference: OriginalReferenceCall): Promise<GeneralImageServiceResult>;
}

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
      rawBlock = readStringField(errObj, ['status']);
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
function canvasFor(width: number, height: number, imageSize: '1K' | '2K', lite = false): Canvas | null {
  const canvases = imageSize === '2K' ? [{ ratio: '3:2', width: 2528, height: 1696 }] : lite ? CANVASES.filter(canvas => LITE_RATIOS.has(canvas.ratio)) : CANVASES;
  const candidates = canvases.filter(canvas => canvas.width >= width && canvas.height >= height);
  candidates.sort((a, b) => Math.abs(Math.log(a.width / a.height / (width / height))) - Math.abs(Math.log(b.width / b.height / (width / height))) || a.width * a.height - b.width * b.height);
  return candidates[0] ?? null;
}
const CANVAS_2K: Canvas = Object.freeze({ ratio: '3:2', width: 2528, height: 1696 });
const FOCUS_1K_RATIOS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9']);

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
 * Selects the full-frame or focus-window carrier and effective size ('1K' | '2K').
 * Under imageSize 'auto', uses '2K' (2528x1696) whenever the padded focus crop or unmasked frame has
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
  lite = false,
  source: Uint8Array | null = null,
): GeminiFullFramePlan | null {
  if (imageSize !== 'auto') {
    const canvas = fullFrameCanvasFor(width, height, imageSize, lite);
    if (!canvas) return null;
    const frameMapping = createGeminiFrameMapping(width, height, canvas.width, canvas.height);
    if (!frameMapping) return null;
    const rawFocus = focusMode === 'auto' ? planGeminiFocusWindow(mask, width, height, canvas.width, canvas.height) : null;
    const focus = rawFocus && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, rawFocus) ? rawFocus : null;
    return { imageSize, canvas, focus, mapping: focus ? focus.mapping : frameMapping };
  }
  const fullFrame1K = fullFrameCanvasFor(width, height, '1K', lite);
  const upscaleDetail = isGeminiUpscaleDetailPrompt(prompt);
  if (mask !== null && focusMode === 'auto') {
    const focus2K = !lite ? planGeminiFocusWindow(mask, width, height, CANVAS_2K.width, CANVAS_2K.height, fullFrame1K ?? undefined) : null;
    if (focus2K && (Math.max(focus2K.width, focus2K.height) > 1024 || upscaleDetail) && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, focus2K)) {
      return { imageSize: '2K', canvas: CANVAS_2K, focus: focus2K, mapping: focus2K.mapping };
    }
    const candidates1K = CANVASES.filter(c => FOCUS_1K_RATIOS.has(c.ratio));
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
      if (focus2K && Math.max(best1K.focus.width, best1K.focus.height) > 1024 && focusWindowHasEnoughExteriorAnchors(source, mask, width, height, focus2K)) {
        return { imageSize: '2K', canvas: CANVAS_2K, focus: focus2K, mapping: focus2K.mapping };
      }
      if (focusWindowHasEnoughExteriorAnchors(source, mask, width, height, best1K.focus)) {
        return { imageSize: '1K', canvas: best1K.canvas, focus: best1K.focus, mapping: best1K.focus.mapping };
      }
    }
  }
  if (!lite && (Math.max(width, height) > 1024 || upscaleDetail)) {
    const canvas2K = fullFrameCanvasFor(width, height, '2K', false);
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

// Exact Nano Banana 2.1 sizes: https://aistudio.google.com/docs/image-generation#aspect-ratios-and-image-size
function fullFrameCanvasFor(width: number, height: number, imageSize: '1K' | '2K', lite = false): Canvas | null {
  const canvases = imageSize === '2K' ? [CANVAS_2K] : lite ? CANVASES.filter(canvas => LITE_RATIOS.has(canvas.ratio)) : CANVASES;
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
  if (!isRecord(payload) || !Array.isArray(payload.steps)) return false;
  for (const step of payload.steps) {
    if (!isRecord(step) || !Array.isArray(step.content)) continue;
    for (const item of step.content) {
      if (isRecord(item) && item.type === 'image') return true;
    }
  }
  return false;
}

function responseFailure(reason: GeneralImageResponseFailureReason, receipt?: GeneralImageImageReceipt): ImageServiceFailure {
  return new ImageServiceFailure('invalid', 'sent', 'Gemini did not return one admitted JPEG image.', { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason }, undefined, receipt);
}
type GeneralImageResponseFailureReason = Exclude<GeneralImageImageResponseDiagnostic['reason'], 'image-geometry'>;
function imageBytes(payload: unknown, model: string, canvas: Canvas, receipt?: GeneralImageImageReceipt): Uint8Array {
  const invalid = (reason: GeneralImageResponseFailureReason) => responseFailure(reason, receipt);
  if (!isRecord(payload) || payload.status !== 'completed' || payload.model !== model || !Array.isArray(payload.steps)) throw invalid('response-envelope');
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
  if (image.mime_type !== 'image/jpeg') throw invalid('image-mime');
  if (typeof image.data !== 'string' || image.data.length > MAX_RESPONSE_BYTES || image.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw invalid('image-encoding');
  const bytes = Buffer.from(image.data, 'base64');
  if (bytes.toString('base64') !== image.data) throw invalid('image-encoding');
  const frame = readGeminiJpegGeometry(bytes);
  if (!frame) throw invalid('jpeg-profile');
  if (frame.width !== canvas.width || frame.height !== canvas.height) throw new ImageServiceFailure('invalid', 'sent', 'Gemini did not return one admitted JPEG image.', { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason: 'image-geometry', expectedWidth: canvas.width, expectedHeight: canvas.height, observedWidth: frame.width, observedHeight: frame.height }, undefined, receipt);
  return bytes;
}

export interface GeminiCarrierComposition {
  /** The decoded carrier already mapped back to target geometry (the focus window, or the native frame); zeroed here. */
  readonly frame: Uint8Array;
  readonly source: Uint8Array;
  readonly mask: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  readonly target: { readonly source: Uint8Array; readonly mask: Uint8Array | null; readonly width: number; readonly height: number };
  readonly focus: GeminiFocusWindow | null;
  /** True for the full-frame mapping; false for the padded carrier, whose paste is the binary crop. */
  readonly fullFrame: boolean;
  readonly gateMode: 'off' | 'report';
  readonly targetRects: readonly GeneralImageInspectionRect[] | null;
  /** Native-frame task masks (see GeminiImageServiceOptions.taskRegions); offline replay passes the region pack. */
  readonly taskRegions?: GeminiTaskRegions | null;
  /** The request prompt: without targetRects, boxes cited in it become the gate's allowed area. */
  readonly prompt?: string;
  /** Low-frequency ring-referenced drift mode ('apply' default; 'measure' reports without altering pixels). */
  readonly driftMode?: 'apply' | 'measure';
  /** Optional transport-roundtripped target reference when carrier resampling softened crisp exterior edges. */
  readonly registrationReference?: Uint8Array | null;
  /** Optional global translation/scale registration already applied during carrier-to-target resampling. */
  readonly carrierRegistration?: Readonly<{ reRegistered: boolean; shiftX: number; shiftY: number; scale: number; lossAfter?: number; anchorCount?: number }> | null;
  /** Called after the detail guard, before the native paste (abort and binding checks). */
  readonly checkpoint?: () => void;
}
/** Crops native person masks (1 byte/px or 4 bytes/px RGBA) to the active focus window so drift correction never touches people. */
function cropPersonMasksForWindow(people: readonly Uint8Array[], sourceWidth: number, sourceHeight: number, focus: GeminiFocusWindow | null): readonly Uint8Array[] {
  if (!focus) return people;
  const pixels = sourceWidth * sourceHeight;
  return people.map(person => {
    const stride = person.length === pixels * 4 ? 4 : 1;
    const cropped = new Uint8Array(focus.width * focus.height * stride);
    for (let row = 0; row < focus.height; row++) {
      const from = ((row + focus.y) * sourceWidth + focus.x) * stride;
      cropped.set(person.subarray(from, from + focus.width * stride), row * focus.width * stride);
    }
    return cropped;
  });
}
/**
 * The post-decode pipeline: drift measurement, the mask paste-back, detail restoration, the detail guard, the focus-window
 * paste and the optional gate.
 */
export function composeGeminiCarrierResult(input: GeminiCarrierComposition): { pixels: Uint8Array; measurements: Record<string, number>; facts: string; gate: CollateralGateReport | null } {
  const { frame, source, mask, width, height, target, focus, fullFrame, gateMode } = input;
  const regions = fullFrame && input.taskRegions && taskRegionsFit(input.taskRegions, width, height) ? input.taskRegions : null;
  const regionMeasurement: Record<string, number> = input.taskRegions ? (regions ? { taskRegionsOracle: regions.oracle ? 1 : 0 } : { taskRegionsMismatch: 1 }) : {};
  // Without cited rects, boxes the prompt names (accepted only as a bounded set) stand in as the target.
  let targetRects = input.targetRects;
  if (!targetRects?.length && fullFrame && gateMode === 'report' && typeof input.prompt === 'string') {
    const parsed = parsePromptTargetBoxes(input.prompt, width, height);
    regionMeasurement.promptTargetBoxes = parsed.length;
    if (parsed.length) targetRects = parsed;
  }
  let drift: ReturnType<typeof correctGenerativeDrift> | null = null, restored: ReturnType<typeof restoreGenerativeDetail>;
  let preRegisteredPixels: Uint8Array | null = null;
  let alignedPixels: Uint8Array | null = null;
  let guarded: ReturnType<typeof guardGenerativeDetail>;
  let output: Uint8Array;
  let registrationMeasurement: Record<string, number> = {};
  try {
    const registrationRef = input.registrationReference ?? target.source;
    // Register pure global translation/scale before drift calibration and the strict alignment check (ADR 0163: never warps).
    let appliedGlobal = input.carrierRegistration ?? null;
    let candidateForDrift = frame;
    if (target.mask !== null && !appliedGlobal) {
      const preReg = registerGeminiCarrierFrame({
        candidate: frame,
        candidateWidth: target.width,
        candidateHeight: target.height,
        reference: registrationRef,
        mask: target.mask,
        targetWidth: target.width,
        targetHeight: target.height,
        mapping: null,
      });
      appliedGlobal = preReg;
      if (preReg.reRegistered) {
        preRegisteredPixels = preReg.pixels;
        candidateForDrift = preReg.pixels;
      } else {
        preReg.pixels.fill(0);
      }
    }
    // Apply low-frequency exposure/white-balance carrier drift measured strictly on the boundary ring, never inside people.
    const personMasks = regions?.people.length ? cropPersonMasksForWindow(regions.people, width, height, focus) : undefined;
    drift = correctGenerativeDrift(target.source, candidateForDrift, target.mask, target.width, target.height, {
      apply: input.driftMode !== 'measure',
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
      maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
      ...(personMasks ? { personMasks } : {}),
    });
    const registration = target.mask !== null
      ? alignCandidateToSourceOutsideMask(registrationRef, drift.pixels, target.mask, target.width, target.height)
      : { ok: true as const, pixels: drift.pixels, shiftX: 0, shiftY: 0, reRegistered: false, flatBand: false, bandMeanResidual: 0, texturedMeanResidual: 0, reason: null, message: null };
    if (!registration.ok) {
      throw new ImageServiceFailure('invalid', 'sent', registration.message ?? PIXEL_LOCK_COPY.misalignedCandidate, undefined, 'misaligned-candidate');
    }
    // Also reject when the full clean exterior (d >= 3 across the active frame/window) still exceeds the
    // textured residual tolerance after bounded global registration (catches rotation/zoom near window edges).
    if (
      target.mask !== null
      && !registration.reRegistered
      && appliedGlobal?.anchorCount !== undefined
      && appliedGlobal.anchorCount >= 64
      && appliedGlobal.lossAfter !== undefined
      && appliedGlobal.lossAfter > REGISTRATION_MAX_TEXTURED_RESIDUAL
    ) {
      throw new ImageServiceFailure('invalid', 'sent', PIXEL_LOCK_COPY.misalignedCandidate, undefined, 'misaligned-candidate');
    }
    alignedPixels = registration.reRegistered ? registration.pixels : null;
    if (appliedGlobal?.reRegistered || registration.reRegistered) {
      registrationMeasurement = {
        registrationShiftX: Math.round(((appliedGlobal?.shiftX ?? 0) + registration.shiftX) * 100) / 100,
        registrationShiftY: Math.round(((appliedGlobal?.shiftY ?? 0) + registration.shiftY) * 100) / 100,
        registrationScale: appliedGlobal?.reRegistered ? appliedGlobal.scale : 1,
      };
    }
    // Every masked carrier (padded or full-frame) composites strictly inside the mask with a 2 px inward feather;
    // a focus window copies its crop unfeathered here and applies the 2 px inward feather once back on the native frame.
    const pasted = pasteGeminiFullFrame(registration.pixels, target.source, target.mask, target.width, target.height, focus ? 0 : GEMINI_PASTE_FEATHER_PIXELS);
    const prompt = input.prompt ?? '';
    restored = restoreGenerativeDetail(target.source, pasted, target.mask, target.width, target.height, generativePreservationMode(prompt), { prompt });
    // Restoration keeps strongly de-textured areas as the edit; damped-but-correlated texture is softening and regains source detail, except inside the target mask on removal/fill/recolour intents.
    guarded = guardGenerativeDetail(target.source, restored.pixels, target.width, target.height, { prompt, mask: target.mask });
    input.checkpoint?.();
    output = guarded.pixels;
    if (focus) {
      output = pasteGeminiFocusWindow(guarded.pixels, source, mask!, focus);
    }
    if (target.mask !== null) {
      const compositedTarget = focus ? cropGeminiFocusWindow(output, focus) : output;
      const spill = detectBoundarySpillDiscontinuity(target.source, registration.pixels, target.mask, target.width, target.height, compositedTarget);
      if (focus) compositedTarget.fill(0);
      if (spill.rejected) {
        throw new ImageServiceFailure('invalid', 'sent', spill.message ?? 'Candidate spilled across the locked region boundary.', undefined, 'boundary-spill-rejected');
      }
    }
    if (focus) {
      guarded.pixels.fill(0); restored.pixels.fill(0); target.source.fill(0); target.mask!.fill(0);
    }
  } finally { frame.fill(0); preRegisteredPixels?.fill(0); drift?.pixels.fill(0); alignedPixels?.fill(0); }
  if (mask !== null) {
    verifyCandidatePixelLock(source, output, inwardFeatherWeights(mask, width, height, GEMINI_PASTE_FEATHER_PIXELS));
  }
  // The gate never uses the paste mask as its allowed region: the paste already restored everything outside it, so change
  // outside it is zero by construction. Allowed = the cited (or prompt) boxes padded, joined with the task regions' edge
  // band when they are present; with neither there is nothing to compare against and the gate is skipped.
  let gate: CollateralGateReport | null = null;
  const gateMeasurement: Record<string, number> = {};
  if (gateMode === 'report') {
    const boxes = selectiveTargetBoxes(targetRects ?? null, width, height);
    let gateRegions: CollateralRegions | null = null;
    if (regions) {
      gateRegions = buildCollateralRegions({ width, height, people: regions.people, products: regions.products, props: regions.props, targets: regions.targets, backgroundTargets: regions.backgroundTargets, recolor: regions.recolor, extraAllowed: boxes.length ? allowedFromBoxes(boxes, width, height) : null, targetBoxes: boxes });
      if (!boxes.length) gateMeasurement.collateralAllowedRegionsOnly = 1;
    } else if (boxes.length) gateRegions = { width, height, allowed: allowedFromBoxes(boxes, width, height), protected: [], faces: [], subjects: null, band: 0 };
    else gateMeasurement.collateralGateSkipped = 1;
    if (gateRegions) {
      gate = evaluateCollateralGate(source, output, gateRegions);
      gateMeasurement.collateralFlagged = gate.flagged ? 1 : 0;
      // Every metric the report exposes, strong tier first so the 32-key cap trims evidence-tier metrics before them.
      const order = ['d_meanshift_max', 'a_task_comparea', 'c_halo_dL_max', ...Object.keys(gate.metrics)];
      for (const metric of new Set(order)) if (metric in gate.metrics) gateMeasurement[`collateral_${metric}`] = Math.round(gate.metrics[metric as keyof typeof gate.metrics] * 1e6) / 1e6;
    }
  }
  const facts = [guarded.fact, gate ? collateralGateFact(gate) : ''].filter(Boolean).join(' ');
  return { pixels: output, measurements: { ...drift.measurements, ...registrationMeasurement, ...restored.measurements, ...guarded.measurements, ...regionMeasurement, ...gateMeasurement }, facts, gate };
}

export function createGeminiImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal(options);
}
/** Explicit configuration negotiates ORIGINAL evidence while retaining the ordinary padded carrier. */
export function createGeminiOriginalReferenceImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal(options, undefined, false, undefined, true);
}
/** Production full-frame Gemini image service: automatic focus-window crop, dynamic 2K sizing, and disclosed approved references. */
export function createGeminiFullFrameImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal({
    ...options,
    focusWindow: options.focusWindow ?? 'auto',
    imageSize: options.imageSize ?? 'auto',
    allowApprovedReference: options.allowApprovedReference ?? true,
  }, undefined, true);
}
/** Research-only full-frame mapping; preserves default focusWindow: 'off' and imageSize: '1K'. */
export function createExperimentalGeminiFullFrameImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal(options, undefined, true);
}
export interface ExperimentalGeminiFullFrameSelectedReferenceImageServiceOptions extends GeminiImageServiceOptions { readonly selectedReference: GeminiSelectedReferenceContext }
/** The research host explicitly selects and discloses one task-bound reference; ordinary requests cannot add one. */
export function createExperimentalGeminiFullFrameSelectedReferenceImageService(options: ExperimentalGeminiFullFrameSelectedReferenceImageServiceOptions): GeminiImageService {
  let selectedReference: PreparedGeminiSelectedReference;
  try { selectedReference = prepareGeminiSelectedReference(options.selectedReference); }
  catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference context is not admitted.'); }
  return createGeminiImageServiceInternal({ apiKey: options.apiKey, imageSize: options.imageSize, maxCostMicrosPerCall: options.maxCostMicrosPerCall, model: options.model, fetcher: options.fetcher, focusWindow: options.focusWindow, collateralGate: options.collateralGate, taskRegions: options.taskRegions }, undefined, true, selectedReference);
}
export interface ExperimentalGeminiOriginalDetailImageServiceOptions extends GeminiImageServiceOptions { readonly imageSize?: '1K'; readonly originalDetail: GeminiOriginalDetailContext }
/** Explicit experiment opt-in shares one reviewed ORIGINAL detail through the existing transport. */
export function createExperimentalGeminiOriginalDetailImageService(options: ExperimentalGeminiOriginalDetailImageServiceOptions): GeminiImageService {
  if (options.imageSize !== undefined && options.imageSize !== '1K') throw new Error('Gemini original detail experiment requires the 1K carrier.');
  let detail: PreparedGeminiOriginalDetail;
  try { detail = prepareGeminiOriginalDetail(options.originalDetail); }
  catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini original detail context is not admitted.'); }
  return createGeminiImageServiceInternal({ apiKey: options.apiKey, imageSize: '1K', maxCostMicrosPerCall: options.maxCostMicrosPerCall, model: options.model, fetcher: options.fetcher, focusWindow: options.focusWindow }, detail);
}
function createGeminiImageServiceInternal(options: GeminiImageServiceOptions, originalDetail?: PreparedGeminiOriginalDetail, fullFrame = false, selectedReference?: PreparedGeminiSelectedReference, originalReferenceEnabled = false): GeminiImageService {
  const imageSize = options.imageSize ?? '1K';
  if (imageSize !== '1K' && imageSize !== '2K' && imageSize !== 'auto') throw new Error('Gemini image size is not admitted.');
  if (imageSize === 'auto' && (!fullFrame || originalDetail || selectedReference || originalReferenceEnabled)) throw new Error('Gemini dynamic image size requires the full-frame carrier.');
  const focusMode = options.focusWindow ?? 'off';
  // The padded, original-detail and reference carriers bind the whole target; only the plain full-frame mapping may crop.
  if (focusMode !== 'off' && (focusMode !== 'auto' || !fullFrame || selectedReference || originalDetail || originalReferenceEnabled)) throw new Error('Gemini focus window is not admitted.');
  const allowApprovedReference = options.allowApprovedReference === true;
  if (allowApprovedReference && (!fullFrame || originalDetail || selectedReference || originalReferenceEnabled)) throw new Error('Gemini approved reference requires the full-frame carrier.');
  const gateMode = options.collateralGate ?? 'off';
  if (gateMode !== 'off' && (gateMode !== 'report' || !fullFrame)) throw new Error('Gemini collateral gate is not admitted.');
  const taskRegions = options.taskRegions ?? null;
  if (taskRegions !== null && (!fullFrame || originalDetail || originalReferenceEnabled)) throw new Error('Gemini task regions are not admitted.');
  if (selectedReference && (!fullFrame || originalDetail)) throw new Error('Gemini selected reference transport is not admitted.');
  if (originalReferenceEnabled && (fullFrame || originalDetail || selectedReference)) throw new Error('Original reference carrier is not admitted.');
  const imageModel = options.model ?? REVIEWED_MODEL;
  if (imageModel !== REVIEWED_MODEL && imageModel !== GEMINI_IMAGE_LITE_MODEL) throw new Error('Gemini image model is not admitted.');
  const lite = imageModel === GEMINI_IMAGE_LITE_MODEL;
  if (lite && imageSize !== '1K') throw new Error('Gemini Lite image model supports only the 1K carrier.');
  const baseRevision = originalReferenceEnabled
    ? (imageSize === '2K' ? GEMINI_IMAGE_ORIGINAL_REFERENCE_2K_EXECUTION_REVISION : GEMINI_IMAGE_ORIGINAL_REFERENCE_EXECUTION_REVISION)
    : selectedReference
    ? (imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_REFERENCE_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_REFERENCE_EXECUTION_REVISION)
    : fullFrame && focusMode === 'auto'
    ? (imageSize === 'auto' ? GEMINI_IMAGE_FULL_FRAME_FOCUS_AUTO_EXECUTION_REVISION : imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_FOCUS_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_FOCUS_EXECUTION_REVISION)
    : fullFrame
    ? (imageSize === 'auto' ? GEMINI_IMAGE_FULL_FRAME_AUTO_EXECUTION_REVISION : imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_EXECUTION_REVISION)
    : originalDetail ? GEMINI_IMAGE_ORIGINAL_DETAIL_EXECUTION_REVISION : imageSize === '2K' ? GEMINI_IMAGE_2K_EXECUTION_REVISION : GEMINI_IMAGE_EXECUTION_REVISION;
  const executionRevision = lite ? baseRevision + GEMINI_IMAGE_LITE_REVISION_SUFFIX : baseRevision;
  const key = options.apiKey.trim();
  const cap = options.maxCostMicrosPerCall;
  if (!key || !Number.isSafeInteger(cap) || cap < (lite ? GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS : GEMINI_IMAGE_MIN_RESERVATION_MICROS) || cap > 100_000_000) throw new Error('Gemini image service configuration is unavailable.');
  const fetcher = options.fetcher ?? fetch;
  const requestTimeoutMs = Math.max(10, Math.round(options.requestTimeoutMs ?? 300_000));
  // The opaque recipient instance expires with its immutable credential/transport closure.
  const recipientDigest = originalReferenceEnabled ? createHash('sha256').update(INTERACTIONS + '\n' + imageModel + '\n').update(randomBytes(32)).digest('hex') : null;
  const referenceCapability: GeneralImageOriginalReferenceCapability | null = recipientDigest ? Object.freeze({ version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, ready: true, executionRevision, recipientDigest, ...GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS }) : null;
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
    const family = names.map(name => ({ name, version: /^gemini-nano-banana-(\d+)(?:\.(\d+))?(?:-.+)?$/.exec(name) }))
      .filter(item => item.version !== null)
      .sort((a, b) => Number(b.version![1]) - Number(a.version![1]) || Number(b.version![2] ?? 0) - Number(a.version![2] ?? 0) || Number(a.name !== REVIEWED_MODEL) - Number(b.name !== REVIEWED_MODEL));
    if (family[0]?.name !== REVIEWED_MODEL) throw new Error('Latest Gemini image model or price is unavailable.');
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
  async function imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal, referenceCall?: OriginalReferenceCall): Promise<GeneralImageServiceResult> {
      abortIfNeeded(signal);
      const callReference = referenceCall && recipientDigest ? resolveOriginalReferenceCall(referenceCall, request, recipientDigest, signal) : null;
      if (referenceCall ? !originalReferenceEnabled || !callReference || request.reference?.source !== 'ORIGINAL' : request.reference !== undefined) throw new ImageServiceFailure('input', 'notSent', 'Original reference execution is not admitted.');
      if (request.approvedReference !== undefined && request.approvedReferences !== undefined) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
      const requestedApprovedReferences = approvedReferencesOf(request);
      if (request.approvedReferences !== undefined && (!Array.isArray(request.approvedReferences) || request.approvedReferences.length === 0 || request.approvedReferences.length > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount)) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
      if (requestedApprovedReferences.length > 0 && (!allowApprovedReference || selectedReference || callReference)) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference context is not admitted.');
      if (request.approvedReferenceDigests !== undefined && (!Array.isArray(request.approvedReferenceDigests) || request.approvedReferenceDigests.length !== requestedApprovedReferences.length)) throw new ImageServiceFailure('input', 'notSent', 'Gemini approved reference digests are not admitted.');
      if (!Number.isSafeInteger(request.maxCostMicros) || request.maxCostMicros < 1 || typeof request.prompt !== 'string' || !request.prompt.trim() || request.prompt.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) throw new ImageServiceFailure('input', 'notSent', 'Gemini image request is not admitted.');
      const reservedMicros = Math.min(cap, request.maxCostMicros);
      if ((originalDetail || fullFrame || originalReferenceEnabled) && (!request.imageService || request.imageService.provider !== 'gemini' || request.imageService.model !== imageModel || request.imageService.executionRevision !== executionRevision || request.imageService.maxCostMicrosPerCall !== cap)) throw new ImageServiceFailure('input', 'notSent', 'Gemini execution identity is not admitted.');
      const { source, mask, width, height, effectiveImageSize, boundMicros, publishedImagePriceMicros, canvas, focus, mapping, target, stillBound, x, y, detailParts, selectedReferenceParts, preparedApprovedReferences } =
        await runWorkerRaster(signal, () => {
          const source = decodeGeneralImagePixels(request.source);
          const mask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
          const { width, height } = request.source;
          if (!source || request.mask !== null && (!mask || request.mask.width !== width || request.mask.height !== height)) throw new ImageServiceFailure('input', 'notSent', 'Gemini image dimensions are unsupported.');
          const fullPlan = fullFrame ? selectGeminiFullFramePlan(width, height, mask, request.prompt, imageSize, focusMode, lite, source) : null;
          const effectiveImageSize: '1K' | '2K' = fullPlan ? fullPlan.imageSize : (imageSize === '2K' ? '2K' : '1K');
          const boundMicros = geminiImageCostBound(imageModel, effectiveImageSize);
          const publishedImagePriceMicros = geminiImagePublishedPrice(imageModel, effectiveImageSize);
          if (boundMicros === null || publishedImagePriceMicros === null || boundMicros > reservedMicros) throw new ImageServiceFailure('billing', 'notSent', boundMicros === null || publishedImagePriceMicros === null ? 'This image model has no reviewed price bound.' : `This image request needs ${String(boundMicros)} micro-dollars; the remaining allowance is ${String(reservedMicros)}.`);
          const canvas = fullPlan ? fullPlan.canvas : fullFrame ? null : canvasFor(width, height, effectiveImageSize, lite);
          if (!canvas) throw new ImageServiceFailure('input', 'notSent', 'Gemini image dimensions are unsupported.');
          const focus = fullPlan ? fullPlan.focus : null;
          const mapping = fullPlan ? fullPlan.mapping : null;
          const target = focus ? { source: cropGeminiFocusWindow(source, focus), mask: cropGeminiFocusWindow(mask!, focus), width: focus.width, height: focus.height } : { source, mask, width, height };
          const binding = originalDetail || fullFrame || originalReferenceEnabled ? { taskId: request.taskId, intentEpoch: request.intentEpoch, prompt: request.prompt, maxCostMicros: request.maxCostMicros, referenceSource: request.reference?.source, approvedRefs: approvedReferenceSnapshot(request), approvedDigests: JSON.stringify(request.approvedReferenceDigests ?? null), width, height, rgbaBase64: request.source.rgbaBase64, maskWidth: request.mask?.width ?? null, maskHeight: request.mask?.height ?? null, maskRgbaBase64: request.mask?.rgbaBase64 ?? null } : null;
          const stillBound = () => !binding || request.imageService?.provider === 'gemini' && request.imageService.model === imageModel && request.imageService.executionRevision === executionRevision && request.imageService.maxCostMicrosPerCall === cap && request.taskId === binding.taskId && request.intentEpoch === binding.intentEpoch && request.prompt === binding.prompt && request.maxCostMicros === binding.maxCostMicros && request.reference?.source === binding.referenceSource && approvedReferenceSnapshot(request) === binding.approvedRefs && JSON.stringify(request.approvedReferenceDigests ?? null) === binding.approvedDigests && request.source.width === binding.width && request.source.height === binding.height && request.source.rgbaBase64 === binding.rgbaBase64 && (request.mask?.width ?? null) === binding.maskWidth && (request.mask?.height ?? null) === binding.maskHeight && (request.mask?.rgbaBase64 ?? null) === binding.maskRgbaBase64;
          const x = mapping ? 0 : Math.floor((canvas.width - width) / 2), y = mapping ? 0 : Math.floor((canvas.height - height) / 2);
          let detailParts: ReturnType<typeof geminiOriginalDetailParts> = [];
          if (originalDetail) {
            try { detailParts = geminiOriginalDetailParts(originalDetail, request.source, source, mask, request.taskId, request.intentEpoch, x, y); }
            catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini original detail target binding is not admitted.'); }
          }
          const preparedApprovedReferences = requestedApprovedReferences.map((entry, index) =>
            prepareApprovedReferenceForRequest(entry, request, source, mask, request.approvedReferenceDigests?.[index]),
          );
          let selectedReferenceParts: readonly Readonly<{ type: string; text?: string; mime_type?: string; data?: string }>[] = [];
          if (selectedReference || callReference) {
            try { selectedReferenceParts = geminiSelectedReferenceParts((callReference ?? selectedReference)!, request.source, source, mask, request.taskId, request.intentEpoch); }
            catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference target binding is not admitted.'); }
          } else if (preparedApprovedReferences.length > 0) {
            try {
              selectedReferenceParts = preparedApprovedReferences.flatMap(prepared =>
                geminiSelectedReferenceParts(prepared, request.source, source, mask, request.taskId, request.intentEpoch),
              );
            } catch {
              throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference target binding is not admitted.');
            }
          }
          return { source, mask, width, height, effectiveImageSize, boundMicros, publishedImagePriceMicros, canvas, focus, mapping, target, stillBound, x, y, detailParts, selectedReferenceParts, preparedApprovedReferences };
        }).catch(error => { throw error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'notSent'); });
      let model: string;
      try { ({ model } = await status(signal)); }
      catch { throw new ImageServiceFailure('model-unavailable', 'notSent'); }
      if (!stillBound()) throw new ImageServiceFailure('input', 'notSent', fullFrame ? 'Gemini full-frame target binding changed.' : 'Gemini original detail target binding changed.');
      const { preparedSource, body } = await runWorkerRaster(signal, () => {
        if (!stillBound()) throw new ImageServiceFailure('input', 'notSent', 'Gemini image target binding changed.');
        const preparedSource = mapping ? prepareGeminiFullFrame(target.source, mapping) : pad(source, width, height, canvas, x, y);
        const sourceImage = Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data: preparedSource })).toString('base64');
        const input: { type: string; text?: string; mime_type?: string; data?: string }[] = [
          { type: 'text', text: mapping
            ? geminiFullFrameInstruction(canvas.width, canvas.height, focus !== null, request.prompt)
            : `Edit the first image as requested while preserving its exact alignment. The image is centered on a transparent padded canvas. ${request.prompt}` },
          { type: 'image', mime_type: 'image/png', data: sourceImage },
        ];
        if (mask) input.push({ type: 'text', text: 'The following image is an edit mask: white marks editable areas and black marks protected areas. It is not an image to add to the result.' }, { type: 'image', mime_type: 'image/png', data: Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data: mapping ? prepareGeminiFullFrameMask(target.mask!, mapping) : maskGuide(mask, width, height, canvas, x, y) })).toString('base64') });
        input.push(...detailParts, ...selectedReferenceParts);
        abortIfNeeded(signal);
        const body = JSON.stringify({ model, input, store: false, tools: [], generation_config: { max_output_tokens: GEMINI_IMAGE_MAX_OUTPUT_TOKENS, thinking_level: 'minimal', tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: canvas.ratio, image_size: effectiveImageSize } });
        return { preparedSource, body };
      }).catch(error => { throw error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'notSent'); });
      if ((selectedReference || originalReferenceEnabled || preparedApprovedReferences.length > 0) && Buffer.byteLength(body, 'utf8') > GEMINI_IMAGE_REFERENCE_MAX_REQUEST_BYTES) throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference request exceeded its byte limit.');
      // Give the edit socket's disconnect a turn before consuming the reference admission or starting the POST.
      await setImmediate();
      if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
      if (!stillBound()) throw new ImageServiceFailure('input', 'notSent', 'Gemini image target binding changed.');
      await recordImageEscalation({
        recipient: INTERACTIONS, model, executionRevision, requestBytes: Buffer.byteLength(body, 'utf8'), quotedMicros: boundMicros,
        crop: focus ? { x: focus.x, y: focus.y, width: focus.width, height: focus.height }
          : { x: 0, y: 0, width, height },
      }, signal);
      if (signal.aborted || !stillBound()) throw new ImageServiceFailure('input', 'notSent');
      if (referenceCall && (!recipientDigest || !consumeOriginalReferenceSend(referenceCall, request, recipientDigest, body, GEMINI_IMAGE_REFERENCE_MAX_REQUEST_BYTES, signal))) throw new ImageServiceFailure('input', 'notSent', 'Original reference disclosure is no longer current.');
      const pricingReceipt: GeneralImageImageReceipt = Object.freeze({ chargedMicros: boundMicros, costStatus: 'upper-bound', reservedMicros });
      const upstreamAbort = new AbortController();
      const timeoutTimer = setTimeout(() => { upstreamAbort.abort(); }, requestTimeoutMs);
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
          const modelMatches = !isRecord(errorPayload) || errorPayload.model === undefined || errorPayload.model === model;
          const errorActual = modelMatches ? geminiImageActualCost(model, errorUsage, effectiveImageSize) : null;
          const invalidErrorUsage = errorUsage !== undefined && errorActual === null;
          const baseFailure = imageFailureForStatus(response.status);
          // Google Gemini API billing documentation (https://ai.google.dev/gemini-api/docs/billing):
          // "If your request fails with a 400 or 500 error, you won't be charged for the tokens used.
          // However, the request will still count against your quota."
          // Only when no usage (and no malformed usage) is present and no image was returned do we settle
          // at $0 (for documented 400/5xx errors) or at the published single-image price (for other non-OK errors).
          const documentedNotBilled = !errorActual && !invalidErrorUsage && (response.status === 400 || (response.status >= 500 && response.status <= 599));
          const upstreamFailure = documentedNotBilled
            ? extractGeminiUpstreamFailure(response.status, errorPayload, errorRawText, [key])
            : undefined;
          const errorReceipt: GeneralImageImageReceipt = errorActual
            ? { ...errorActual, costStatus: 'actual', reservedMicros }
            : invalidErrorUsage
              ? pricingReceipt
              : documentedNotBilled
                ? Object.freeze({
                    chargedMicros: 0,
                    costStatus: 'reported' as const,
                    reservedMicros,
                    usageStatus: 'not-billed-provider-docs' as const,
                    ...(upstreamFailure ? { upstreamFailure } : {}),
                  })
                : Object.freeze({ chargedMicros: publishedImagePriceMicros, costStatus: 'upper-bound' as const, reservedMicros, usageStatus: 'estimated-failed-no-image' as const });
          const errEvidence: AdapterSettlementEvidence = {
            quoteMicros: boundMicros,
            ...(errorActual
              ? { reportedUsage: { ...errorActual, costStatus: 'actual' as const } }
              : invalidErrorUsage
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
      const actual = isRecord(payload) && payload.model === model ? geminiImageActualCost(model, rawPayloadUsage, effectiveImageSize) : null;
      const invalidUsage = rawPayloadUsage !== undefined && actual === null;
      const payloadHasImage = geminiPayloadContainsImage(payload);
      // When HTTP 200 returned a parsed JSON error/empty envelope with NO image and NO usage, settle at the
      // published single-image price (estimated) instead of the worst-case upper bound. Any response that
      // returned an image (or malformed usage) keeps the full upper-bound quote so it is never under-counted.
      const noImageFailure = !actual && !invalidUsage && !payloadHasImage;
      const receipt: GeneralImageImageReceipt = actual
        ? { ...actual, costStatus: 'actual' as const, reservedMicros }
        : noImageFailure
          ? Object.freeze({ chargedMicros: publishedImagePriceMicros, costStatus: 'upper-bound' as const, reservedMicros, usageStatus: 'estimated-failed-no-image' as const })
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
      // An already-sent Gemini call cannot be cancelled upstream; settle reported usage (or request pricing bound) and discard pixels.
      if (signal.aborted) throw stoppedFailure();
      const bindingFailure = () => attachAdapterSettlementEvidence(
        new ImageServiceFailure('invalid', 'sent', fullFrame ? 'Gemini full-frame target binding changed.' : 'Gemini original detail target binding changed.', undefined, undefined, receipt),
        settlementEvidence,
      );
      if (!stillBound()) throw bindingFailure();
      // Once usage is parsed from the provider response, Stop or any local decode/post-processing failure
      // must still settle that parsed receipt and evidence instead of falling back to an unconfirmed hold.
      try {
        return await runWorkerRaster(signal, async () => {
          const bytes = imageBytes(payload, model, canvas, receipt);
          const decoded = await decodeGeminiJpeg(bytes, canvas.width, canvas.height, signal, effectiveImageSize);
          let registrationReference: Uint8Array | null = null;
          try {
            if (signal.aborted) throw stoppedFailure();
            // Every carrier re-renders through the model and JPEG: global translation/scale registration aligns the carrier
            // in one resampling pass against the identically transported source before drift calibration and detail recovery.
            const transportResampled = mapping !== null && (mapping.sourceWidth !== mapping.carrierWidth || mapping.sourceHeight !== mapping.carrierHeight);
            if (target.mask !== null && transportResampled) {
              registrationReference = mapGeminiFullFrame(preparedSource, mapping);
            }
            const carrierRegistration = target.mask !== null
              ? registerGeminiCarrierFrame({
                  candidate: decoded,
                  candidateWidth: canvas.width,
                  candidateHeight: canvas.height,
                  reference: registrationReference ?? target.source,
                  mask: target.mask,
                  targetWidth: target.width,
                  targetHeight: target.height,
                  mapping,
                  padX: x,
                  padY: y,
                })
              : null;
            const frame = carrierRegistration
              ? carrierRegistration.pixels
              : (mapping ? mapGeminiFullFrame(decoded, mapping) : carrierWindow(decoded, width, height, canvas, x, y));
            const targetRects = gateMode === 'report' ? requestTargetRects(request) : null;
            const composed = composeGeminiCarrierResult({
              frame, source, mask, width, height, target, focus, fullFrame: mapping !== null, gateMode, targetRects, taskRegions, prompt: request.prompt, driftMode: options.driftMode,
              registrationReference,
              carrierRegistration: carrierRegistration ? { reRegistered: carrierRegistration.reRegistered, shiftX: carrierRegistration.shiftX, shiftY: carrierRegistration.shiftY, scale: carrierRegistration.scale, lossAfter: carrierRegistration.lossAfter, anchorCount: carrierRegistration.anchorCount } : null,
              checkpoint: () => { if (signal.aborted) throw stoppedFailure(); if (!stillBound()) throw bindingFailure(); },
            });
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
            const measurements = capGeminiMeasurements({ sourceWidth: width, sourceHeight: height, carrierWidth: canvas.width, carrierHeight: canvas.height,
              carrierSourceX: x, carrierSourceY: y, carrierSourceAreaFraction: width * height / (canvas.width * canvas.height),
              providerOutputWidth: canvas.width, providerOutputHeight: canvas.height, transportResampled: 0,
              ...(focus ? geminiFocusWindowMeasurements(focus) : mapping ? geminiFrameMappingMeasurements(mapping) : {}), ...composed.measurements });
            const result: GeneralImageServiceResult = {
              pixels,
              summary: composed.facts ? `External image-edit candidate received. ${composed.facts}` : 'External image-edit candidate received.',
              measurements,
              ...(actual ? { ...actual, costStatus: 'actual' as const, reservedMicros } : { chargedMicros: boundMicros, costStatus: 'upper-bound' as const }),
            };
            return attachAdapterSettlementEvidence(result, settlementEvidence);
          } finally {
            decoded.fill(0);
            registrationReference?.fill(0);
          }
        });
      } catch (error) {
        throw wrapPostResponseError(error);
      } finally {
        preparedSource.fill(0);
      }
  }
  return Object.freeze({
    status,
    imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal) => imageEdit(request, signal),
    ...(referenceCapability ? {
      originalReferenceCapability: () => referenceCapability,
      imageEditWithOriginalReference: (request: GeneralImageServiceRequest, signal: AbortSignal, reference: OriginalReferenceCall) => {
        if (!reference) return Promise.reject(new ImageServiceFailure('input', 'notSent', 'Original reference execution is not admitted.'));
        return imageEdit(request, signal, reference);
      },
    } : {}),
  });
}
