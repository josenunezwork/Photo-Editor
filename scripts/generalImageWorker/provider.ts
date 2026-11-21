import { runWorkerRaster } from './computePool';
import type { GeneralImageImageReceipt } from '@/lib/automation/generalImage/types';
import { openAIImageActualCost, openAIImageCostBound, openAIImageInputTokenBound, openAIImageTextTokenEstimate, openAIImageUsage } from './imagePrices';
import { createImageVariantSelectorProvider } from './imageVariantSelectorProvider';
import type { GeneralImageImageVariantSelectionBackend } from '@/lib/automation/generalImage/imageVariantTypes';
import { requestProviderPreflight } from './providerPreflight';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { collectionRepairUsageOverage, prepareGeneralImageCollectionRepairModelContract, validateGeneralImageCollectionRepairModelDecision, type GeneralImageCollectionRepairBackend } from './collectionRepairModelContract';
import { prepareGeneralImageCollectionSampleModelContract, validateGeneralImageCollectionSampleModelDecision } from './collectionSampleSelectionModelContract';
import type { GeneralImageCollectionSampleBackend } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal, generalImageModelInputParts } from './modelContract';
import { generativePreservationMode, restoreGenerativeDetail } from './generativeDetailRestoration';
import { guardGenerativeDetail } from './localDetailGuard';
import { cropGeminiFocusWindow, geminiFocusWindowMeasurements, mapGeminiFullFrame, pasteGeminiFocusWindow, pasteGeminiFullFrame, planGeminiFocusWindow, prepareGeminiFullFrame, type GeminiFocusWindow } from './geminiFrameMapping';
import { ImageServiceFailure, imageFailureForStatus } from './imageServiceFailure';
import {
  attachAdapterBatchSettlementEvidence,
  attachAdapterSettlementEvidence,
  splitQuoteMicros,
  type AdapterSettlementEvidence,
} from './paidImageCall';
/**
 * Node-only model and optional image-edit broker for the General Image worker.
 * It translates bounded task data into provider requests; it never publishes a
 * result or gives generated programs a network path.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { parseProviderUsage, resolveRoutingPolicy, upperModelCostMicros } from './providerRouting';
import { matchesProviderRoutingPolicy } from './policyIdentity';

import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, generalImageByteLength } from '@/lib/automation/generalImage/pixels';
import { GeneralImageModelTurnError, generalImageModelRefusalCauseForStatus } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from '@/lib/automation/generalImage/protocol';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImagePartialPreviewListener,
  type GeneralImageProposal,
  type GeneralImageModelReceipt,
  type GeneralImageModelRoutingPolicy,
  type GeneralImageModelTurnResult,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';

const OPENAI_RESPONSES_ENDPOINT = 'https://api.openai.com/v1/responses';
const OPENAI_IMAGES_EDITS_ENDPOINT = 'https://api.openai.com/v1/images/edits';
const DEFAULT_IMAGE_MODEL = 'gpt-image-2.6-sunburst';
const MAX_PROVIDER_RESPONSE_BYTES = 512 * 1024;
const MAX_IMAGE_PROVIDER_RESPONSE_BYTES = GENERAL_IMAGE_MAX_WIRE_BYTES;
const OPENAI_PARTIAL_IMAGE_COUNT = 2;
const OPENAI_PARTIAL_STREAM_MIN_CEILING_MICROS = 220_000;
const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const OPENAI_IMAGE_MAX_WIDTH = 3840;
const OPENAI_IMAGE_MAX_HEIGHT = 2160;

export interface GeneralImageProviderBackend extends Partial<GeneralImageImageVariantSelectionBackend>, Partial<GeneralImageCollectionSampleBackend>, Partial<GeneralImageCollectionRepairBackend> {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal, deadlineAt?: number): Promise<GeneralImageModelTurnResult>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<GeneralImageServiceResult>;
  imageEditMany?(request: GeneralImageServiceRequest, count: 3, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<readonly GeneralImageServiceResult[]>;
  close?(): Promise<void>;
}

export interface GeneralImageProviderEnvironment {
  readonly OPENAI_API_KEY?: string;
}

export interface GeneralImageImageServiceConfiguration {
  readonly maxCostMicrosPerCall: number;
  readonly model?: string;
}

export const OPENAI_IMAGE_EXECUTION_REVISION = 'openai-image-png-v5' as const;
/** One resend after a 429: wait what the provider states (at most 20 s; 2 s when it states nothing) and only with a minute of the call's time left. */
export const RATE_RETRY_MAX_WAIT_MS = 20_000, RATE_RETRY_DEFAULT_WAIT_MS = 2_000, RATE_RETRY_MIN_REMAINING_MS = 60_000;

/** Off until a runner probe proves the Responses endpoint accepts prompt_cache_key; preflight counts and pricing never see it. */
export const GENERAL_IMAGE_PROMPT_CACHE_KEY_ENABLED = false;
/** One cache-routing key per task, role and route; the lean runner's shared-backend.mjs must produce the same string. */
export function generalImagePromptCacheKey(role: string, route: string, taskId: string): string {
  return `gi-${role}-${route}-${createHash('sha256').update(taskId).digest('hex').slice(0, 16)}`;
}
/** Spread into a dispatched Responses body only, never into the input-token-count body. */
export function generalImagePromptCacheField(role: string, route: string, taskId: string, enabled = GENERAL_IMAGE_PROMPT_CACHE_KEY_ENABLED): { prompt_cache_key?: string } {
  return enabled ? { prompt_cache_key: generalImagePromptCacheKey(role, route, taskId) } : {};
}

export interface GeneralImageProviderOptions {
  readonly environment: GeneralImageProviderEnvironment;
  readonly fetcher?: typeof fetch;
  readonly imageService?: GeneralImageImageServiceConfiguration | null;
  readonly model?: string;
  readonly criticModel?: string;
  readonly reasoningEffort?: import('./providerRouting').GeneralImageRoutingConfiguration['reasoningEffort'];
  readonly workerId: string;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
}

function validString(value: unknown, maximum: number, minimum = 0): value is string {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

function finiteInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function extractOutputText(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (validString(value.output_text, MAX_PROVIDER_RESPONSE_BYTES, 1)) return value.output_text;
  if (!Array.isArray(value.output)) return null;
  let text = '';
  for (const item of value.output) {
    if (!isRecord(item) || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (!isRecord(part) || part.type !== 'output_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES, 1)) continue;
      text += part.text;
      if (text.length > MAX_PROVIDER_RESPONSE_BYTES) return null;
    }
  }
  return text || null;
}

function responseFailureReason(value: unknown): 'output-incomplete' | 'provider-refused' | null {
  if (!isRecord(value)) return null;
  if (value.status === 'incomplete') return 'output-incomplete';
  if (value.status !== 'completed') return 'provider-refused';
  if (!Array.isArray(value.output)) return null;
  return value.output.some(item => isRecord(item) && Array.isArray(item.content)
    && item.content.some(part => isRecord(part) && part.type === 'refusal'))
    ? 'provider-refused'
    : null;
}

/** Selection accepts text and inert reasoning only; other Responses output items cannot settle a decision. */
function closedSelectionOutput(value: Record<string, unknown>): boolean {
  if (value.output_text !== undefined && !validString(value.output_text, MAX_PROVIDER_RESPONSE_BYTES, 1)) return false;
  if (value.output === undefined) return value.output_text !== undefined;
  if (!Array.isArray(value.output) || value.output.length > 128) return false;
  let messageText = '';
  for (const item of value.output) {
    if (!isRecord(item)) return false;
    if (item.type === 'reasoning') {
      if (Object.keys(item).some(key => !['id', 'type', 'summary', 'content', 'encrypted_content', 'status'].includes(key))
        || (item.id !== undefined && !validString(item.id, 256, 1))
        || (item.status !== undefined && item.status !== 'completed')
        || !Array.isArray(item.summary) || item.summary.length > 128
        || item.summary.some(part => !isRecord(part) || Object.keys(part).some(key => !['type', 'text'].includes(key)) || part.type !== 'summary_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES))
        || (item.content !== undefined && (!Array.isArray(item.content) || item.content.length > 128 || item.content.some(part => !isRecord(part) || Object.keys(part).some(key => !['type', 'text'].includes(key)) || part.type !== 'reasoning_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES))))
        || (item.encrypted_content !== undefined && item.encrypted_content !== null && !validString(item.encrypted_content, MAX_PROVIDER_RESPONSE_BYTES))) return false;
      continue;
    }
    if (item.type !== 'message' || item.role !== 'assistant'
      || Object.keys(item).some(key => !['id', 'type', 'role', 'status', 'content'].includes(key))
      || (item.id !== undefined && !validString(item.id, 256, 1))
      || (item.status !== undefined && item.status !== 'completed')
      || !Array.isArray(item.content) || item.content.length < 1 || item.content.length > 128) return false;
    for (const part of item.content) {
      if (!isRecord(part)) return false;
      if (part.type === 'refusal') {
        if (Object.keys(part).some(key => !['type', 'refusal'].includes(key)) || !validString(part.refusal, MAX_PROVIDER_RESPONSE_BYTES, 1)) return false;
      } else if (part.type !== 'output_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES, 1)
        || Object.keys(part).some(key => !['type', 'text', 'annotations', 'logprobs'].includes(key))
        || (part.annotations !== undefined && (!Array.isArray(part.annotations) || part.annotations.length !== 0))
        || (part.logprobs !== undefined && (!Array.isArray(part.logprobs) || part.logprobs.length !== 0))) return false;
      if (part.type === 'output_text') messageText += part.text as string;
      if (messageText.length > MAX_PROVIDER_RESPONSE_BYTES) return false;
    }
  }
  return value.output_text === undefined || messageText.length === 0 || value.output_text === messageText;
}

async function boundedJson(response: Response, maximumBytes = MAX_PROVIDER_RESPONSE_BYTES): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Provider response was unavailable.');
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > maximumBytes) throw new Error('Provider response exceeded the configured size limit.');
      parts.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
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

/** Selects the highest-gain OpenAI focus-window crop (1024x1024, 1536x1024, or 1024x1536) when a masked edit benefits >= 1.25x. */
export function planOpenAIFocusWindow(
  localMask: Uint8Array | null,
  sourceWidth: number,
  sourceHeight: number,
  fullGeometry: Readonly<{ width: number; height: number }>,
): GeminiFocusWindow | null {
  if (!localMask) return null;
  let best: { focus: GeminiFocusWindow; scale: number } | null = null;
  for (const carrier of OPENAI_FOCUS_CARRIERS) {
    const focus = planGeminiFocusWindow(localMask, sourceWidth, sourceHeight, carrier.width, carrier.height, fullGeometry);
    if (!focus) continue;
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

/** Reject missing source coverage and two-colour neutral checker patterns along any source-frame edge before alpha restoration. */
function assertSourceFrame(candidate: Uint8Array, source: Uint8Array, width: number, height: number, geometry: ImageEditGeometry): void {
  const pixel = (x: number, y: number) => ((y + geometry.y) * geometry.width + x + geometry.x) * 4;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (source[(y * width + x) * 4 + 3] === 255 && candidate[pixel(x, y) + 3] !== 255) throw new ImageServiceFailure('invalid', 'sent', 'The image result left transparent gaps inside the photograph.');
  }
  if (width >= 32 && height >= 32) {
    const uniformPair = (horizontal: boolean): boolean => {
      const length = horizontal ? width : height, extent = horizontal ? height : width;
      const first = pixel(0, 0);
      let sourceDifference = 0;
      for (let side = 0; side < 2; side++) for (let inset = 0; inset < 2; inset++) for (let i = 0; i < length; i++) {
        const across = side ? extent - 1 - inset : inset, x = horizontal ? i : across, y = horizontal ? across : i;
        const at = pixel(x, y), original = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) {
          if (Math.abs(candidate[at + c]! - candidate[first + c]!) > 1) return false;
          sourceDifference += Math.abs(source[original + c]! - candidate[at + c]!);
        }
      }
      if (sourceDifference / (length * 12) <= 8) return false;
      // A bar ends at a full-width discontinuity; a plain backdrop ends first at the object's silhouette.
      for (let inset = 2; inset < Math.min(256, extent / 4); inset++) {
        for (let side = 0; side < 2; side++) {
          const across = side ? extent - 1 - inset : inset;
          let changed = 0;
          for (let i = 0; i < length; i++) {
            const at = horizontal ? pixel(i, across) : pixel(across, i);
            if (Math.max(Math.abs(candidate[at]! - candidate[first]!), Math.abs(candidate[at + 1]! - candidate[first + 1]!), Math.abs(candidate[at + 2]! - candidate[first + 2]!)) > 4) changed++;
          }
          if (changed) return changed > length * 0.8;
        }
      }
      return false;
    };
    if (uniformPair(true) || uniformPair(false)) throw new ImageServiceFailure('invalid', 'sent', 'The image result contains letterboxing inside the photograph.');
  }
  const checkerLine = (length: number, read: (i: number) => number): boolean => {
    let neutral = 0, transitions = 0, previous = -1;
    const levels = new Map<number, number>();
    for (let i = 0; i < length; i++) {
      const at = read(i), r = candidate[at]!, g = candidate[at + 1]!, b = candidate[at + 2]!;
      if (Math.max(r, g, b) - Math.min(r, g, b) > 3 || r < 100) { previous = -1; continue; }
      neutral++;
      const level = Math.round((r + g + b) / 3 / 4);
      levels.set(level, (levels.get(level) ?? 0) + 1);
      if (previous >= 0 && Math.abs(previous - level) >= 2) transitions++;
      previous = level;
    }
    const peaks = [...levels.entries()].sort((a, b) => b[1] - a[1]);
    return neutral > length * 0.85 && transitions >= 4 && transitions < length / 2
      && peaks.length >= 2 && peaks[0]![1] + peaks[1]![1] > length * 0.8 && Math.abs(peaks[0]![0] - peaks[1]![0]) >= 2;
  };
  // Check several inset lines too: a provider can bake an opaque checker inside its own white outer frame.
  const depth = Math.min(32, Math.max(1, Math.floor(Math.min(width, height) * 0.03)));
  for (let inset = 0; inset < depth; inset++) {
    if (checkerLine(width, x => pixel(x, inset)) || checkerLine(width, x => pixel(x, height - 1 - inset))
      || checkerLine(height, y => pixel(inset, y)) || checkerLine(height, y => pixel(width - 1 - inset, y))) {
      throw new ImageServiceFailure('invalid', 'sent', 'The image result contains a checkerboard border inside the photograph.');
    }
  }
}

function serviceConfiguration(value: GeneralImageImageServiceConfiguration | null | undefined): GeneralImageImageServiceConfiguration | null {
  if (!value || !finiteInteger(value.maxCostMicrosPerCall, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (value.model !== undefined && !validString(value.model, 128, 1)) return null;
  return value;
}

function apiKey(environment: GeneralImageProviderEnvironment): string {
  return environment.OPENAI_API_KEY?.trim() ?? '';
}

export function createGeneralImageProviderBackend(options: GeneralImageProviderOptions): GeneralImageProviderBackend {
  const key = apiKey(options.environment);
  const imageService = serviceConfiguration(options.imageService);
  const fetcher = options.fetcher ?? fetch;
  const configuration = { model: options.model, criticModel: options.criticModel, reasoningEffort: options.reasoningEffort, maxRepairCallsPerTask: options.maxRepairCallsPerTask, maxConcurrentModelCalls: options.maxConcurrentModelCalls };
  const unavailableCore = { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, repair: { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, critic: { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, 'expert-critic': { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: options.maxRepairCallsPerTask ?? 24, maxConcurrentModelCalls: options.maxConcurrentModelCalls ?? 4, maxInputTokens: 64_000, maxOutputTokens: 8192 };
  const unavailablePolicy: GeneralImageModelRoutingPolicy = Object.freeze({ policyId: createHash('sha256').update(JSON.stringify(unavailableCore)).digest('hex'), ...unavailableCore, routine: Object.freeze(unavailableCore.routine), repair: Object.freeze(unavailableCore.repair), critic: Object.freeze(unavailableCore.critic), 'expert-critic': Object.freeze(unavailableCore['expert-critic']) });
  let resolution: { controller: AbortController; promise: Promise<GeneralImageModelRoutingPolicy>; waiters: number; settled: boolean } | null = null;
  const routing = async (signal: AbortSignal): Promise<GeneralImageModelRoutingPolicy> => {
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    if (!resolution) {
      const controller = new AbortController();
      const state = { controller, promise: Promise.resolve(unavailablePolicy), waiters: 0, settled: false };
      state.promise = resolveRoutingPolicy(fetcher, key, AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]), configuration).then(
        value => { state.settled = true; return value; },
        error => { state.settled = true; if (resolution === state) resolution = null; throw error; },
      );
      resolution = state;
    }
    const current = resolution;
    return await new Promise<GeneralImageModelRoutingPolicy>((resolve, reject) => {
      let settled = false;
      current.waiters += 1;
      const finish = () => {
        if (settled) return false;
        settled = true; signal.removeEventListener('abort', abort); current.waiters -= 1;
        if (!current.settled && current.waiters === 0) { current.controller.abort(); if (resolution === current) resolution = null; }
        return true;
      };
      const abort = () => { if (finish()) reject(new DOMException('The operation was aborted.', 'AbortError')); };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      void current.promise.then(value => { if (finish()) resolve(value); }, error => { if (finish()) reject(error); });
    });
  };

  const overCapTasks = new Set<string>();

  async function editImages(request: GeneralImageServiceRequest, count: 1 | 3, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<readonly GeneralImageServiceResult[]> {
    if (!key || imageService === null) throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.');
    if (request.approvedReference !== undefined || request.approvedReferences !== undefined) throw new ImageServiceFailure('input', 'notSent', 'Approved reference sharing is not admitted on this image service.');
    if (overCapTasks.has(request.taskId)) throw new ImageServiceFailure('billing', 'notSent', 'The provider charged more than your cap. Further paid images are stopped for this run.', undefined, 'allowance-insufficient');
    const configuredCap = imageService.maxCostMicrosPerCall;
    if (!finiteInteger(request.maxCostMicros, 1, Number.MAX_SAFE_INTEGER)) throw new ImageServiceFailure('input', 'notSent', 'The image service request cannot reserve its disclosed cost ceiling.');
    const { geometry, sourcePixels, localMask, focus, carrierWidth, carrierHeight, windowSource, windowMask, uploadMask, requestedQuality, streamPartials, form } =
      await runWorkerRaster(signal, () => {
        const geometry = imageEditGeometry(request.source.width, request.source.height);
        const sourcePixels = decodeGeneralImagePixels(request.source);
        const localMask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
        if (geometry === null || sourcePixels === null || (request.mask !== null && localMask === null)) throw new ImageServiceFailure('input', 'notSent', 'The image service cannot admit these source dimensions.', undefined, 'invalid-input');
        const focus = localMask !== null ? planOpenAIFocusWindow(localMask, request.source.width, request.source.height, geometry) : null;
        const carrierWidth = focus ? focus.mapping.carrierWidth : geometry.width;
        const carrierHeight = focus ? focus.mapping.carrierHeight : geometry.height;
        const windowSource = focus ? cropGeminiFocusWindow(sourcePixels, focus) : null;
        const windowMask = focus && localMask ? cropGeminiFocusWindow(localMask, focus) : null;
        const uploadSource = focus && windowSource ? prepareGeminiFullFrame(windowSource, focus.mapping) : paddedPixels(sourcePixels, request.source.width, request.source.height, geometry);
        const uploadMask = localMask === null ? null : focus && windowMask ? externalFocusMask(windowMask, focus) : externalMask(localMask, request.source.width, request.source.height, geometry);
        const requestedQuality = focus ? 'high' as const : 'auto' as const;
        // OpenAI /v1/images/edits SSE partial streaming applies to single-image calls; native n=3 requests use batch JSON.
        const streamPartials = count === 1 && Boolean(onPartial) && Math.min(configuredCap, request.maxCostMicros) >= OPENAI_PARTIAL_STREAM_MIN_CEILING_MICROS;
        const form = new FormData();
        form.set('model', imageService.model?.trim() || DEFAULT_IMAGE_MODEL);
        form.set('prompt', focus
          ? `This image is a magnified crop of a larger photo that continues past every edge. Keep exact framing, object positions, scale and perspective; do not invent new framing, borders, edges, transparency grid, letterbox or inset. Do not zoom, crop, rotate, or reframe. Apply this edit: ${request.prompt}`
          : `The photo occupies x=${geometry.x}, y=${geometry.y}, width=${request.source.width}, height=${request.source.height} in this edge-extended canvas. Keep that exact frame and every object position. Return a full-bleed photograph, never a border, transparency grid, letterbox or inset. Do not zoom, crop, rotate, or reframe. Apply this edit: ${request.prompt}`);
        form.set('n', String(count));
        form.set('output_format', 'png');
        form.set('size', carrierWidth + 'x' + carrierHeight);
        if (focus) form.set('quality', 'high');
        if (streamPartials) {
          form.set('stream', 'true');
          form.set('partial_images', String(OPENAI_PARTIAL_IMAGE_COUNT));
        }
        form.append('image[]', pngBlob(carrierWidth, carrierHeight, uploadSource), 'source.png');
        if (uploadMask !== null) form.set('mask', pngBlob(carrierWidth, carrierHeight, uploadMask), 'mask.png');
        return { geometry, sourcePixels, localMask, focus, carrierWidth, carrierHeight, windowSource, windowMask, uploadMask, requestedQuality, streamPartials, form };
      }).catch(error => {
        if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
        throw error;
      });
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    const carrierBox = { width: carrierWidth, height: carrierHeight };
    const inputTokens = openAIImageInputTokenBound({ model: String(form.get('model')), prompt: String(form.get('prompt')), images: uploadMask === null ? [carrierBox] : [carrierBox, carrierBox] });
    if (inputTokens === null) throw new ImageServiceFailure('input', 'notSent', 'This image model has no reviewed image-input pre-check. No image was sent and no generation was charged.', undefined, 'price-unavailable');
    const totalBound = openAIImageCostBound({ model: String(form.get('model')), width: carrierWidth, height: carrierHeight, quality: requestedQuality, count, inputTokens, partialImages: streamPartials ? OPENAI_PARTIAL_IMAGE_COUNT : 0, textInputTokens: openAIImageTextTokenEstimate(String(form.get('prompt'))) });
    if (totalBound === null) throw new ImageServiceFailure('input', 'notSent', 'This image model or request has no reviewed price bound.', undefined, 'price-unavailable');
    const reservedMicros = Math.min(configuredCap, request.maxCostMicros);
    if (Math.ceil(totalBound / count) > reservedMicros) throw new ImageServiceFailure('billing', 'notSent', `This image request needs at least ${String(Math.ceil(totalBound / count))} micro-dollars per image (${String(totalBound)} total); the remaining per-image allowance is ${String(Math.min(configuredCap, request.maxCostMicros))}.`, undefined, 'allowance-insufficient');
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    const quotes = splitQuoteMicros(totalBound, count);
    let usage: ReturnType<typeof openAIImageUsage> = null;
    let actual: number | null = null;
    let invalidUsage = false;
    let receipts: readonly GeneralImageImageReceipt[] = quotes.map(quote => ({ chargedMicros: quote, costStatus: 'upper-bound', reservedMicros }));
    const buildEvidences = (): readonly AdapterSettlementEvidence[] =>
      quotes.map((quoteMicros, ordinal) => ({
        quoteMicros,
        ...(actual !== null && usage !== null
          ? {
              reportedUsage: {
                chargedMicros: Math.floor(actual / count) + (ordinal < actual % count ? 1 : 0),
                costStatus: 'actual' as const,
                usage,
              },
            }
          : { invalidUsageFlag: invalidUsage }),
      }));
    const receiveUsage = (value: unknown, partialImages: number): void => {
      const sawUsage = value !== undefined;
      usage = openAIImageUsage(value, { width: carrierWidth, height: carrierHeight, count, partialImages, model: String(form.get('model')) });
      actual = usage ? openAIImageActualCost(String(form.get('model')), usage) : null;
      invalidUsage = sawUsage && actual === null;
      if (actual !== null && actual > reservedMicros * count) overCapTasks.add(request.taskId);
      receipts = quotes.map((quote, ordinal) => ({
        chargedMicros: actual === null ? quote : Math.floor(actual / count) + (ordinal < actual % count ? 1 : 0),
        costStatus: actual === null ? 'upper-bound' : 'actual',
        reservedMicros,
        ...(actual !== null && usage ? { usage } : {}),
      }));
    };
    const upstreamAbort = new AbortController();
    const upstreamTimer = setTimeout(() => upstreamAbort.abort(), 300_000);
    upstreamTimer.unref?.();
    let response: Response;
    try { response = await fetcher(OPENAI_IMAGES_EDITS_ENDPOINT, { method: 'POST', redirect: 'error', signal: upstreamAbort.signal, headers: { Authorization: 'Bearer ' + key }, body: form }); }
    catch { clearTimeout(upstreamTimer); throw new ImageServiceFailure('unknown', 'unknown'); }
    if (!response.ok) {
      let errPayload: unknown = null;
      try { errPayload = await boundedJson(response, 2 * 1024 * 1024); } catch { errPayload = null; }
      finally { clearTimeout(upstreamTimer); }
      const rawErrUsage = isRecord(errPayload) ? (errPayload.usage ?? (isRecord(errPayload.error) ? errPayload.error.usage : undefined)) : undefined;
      if (rawErrUsage !== undefined) receiveUsage(rawErrUsage, streamPartials ? OPENAI_PARTIAL_IMAGE_COUNT : 0);
      const baseFailure = imageFailureForStatus(response.status);
      const evidences = buildEvidences();
      const failure = new ImageServiceFailure(baseFailure.kind, 'sent', baseFailure.message, undefined, undefined, receipts[0], receipts);
      attachAdapterSettlementEvidence(failure, evidences[0]!);
      attachAdapterBatchSettlementEvidence(failure, evidences);
      throw failure;
    }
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
          if (event.type === 'error') throw new ImageServiceFailure('unknown', 'sent', 'The image service stream failed.');
          if (event.type === 'image_edit.partial_image') {
            if (!finiteInteger(event.partial_image_index, 0, OPENAI_PARTIAL_IMAGE_COUNT - 1) || event.partial_image_index <= lastPartialIndex) return;
            if (!validString(event.b64_json, MAX_IMAGE_PROVIDER_RESPONSE_BYTES, 1)) return;
            const partialBytes = providerPngBytes(event.b64_json, carrierWidth, carrierHeight);
            if (!partialBytes || signal.aborted) return;
            try {
              const partialPixels = await runWorkerRaster(signal, async () => {
                const partialDecoded = await decodePngPixels(partialBytes);
                const partialRgba = focus && windowSource && windowMask
                  ? (() => {
                      const mapped = mapGeminiFullFrame(partialDecoded.data, focus.mapping);
                      const pasted = pasteGeminiFullFrame(mapped, windowSource, windowMask, focus.width, focus.height, 0);
                      mapped.fill(0);
                      const restored = restoreGenerativeDetail(windowSource, pasted, windowMask, focus.width, focus.height, generativePreservationMode(request.prompt), { prompt: request.prompt });
                      return pasteGeminiFocusWindow(restored.pixels, sourcePixels, localMask!, focus);
                    })()
                  : restoreGenerativeDetail(sourcePixels, cropAndRestore(partialDecoded.data, sourcePixels, localMask, request.source.width, request.source.height, geometry), localMask, request.source.width, request.source.height, generativePreservationMode(request.prompt), { prompt: request.prompt }).pixels;
                return encodeGeneralImagePixels(request.source.width, request.source.height, partialRgba);
              });
              if (partialPixels && !signal.aborted) {
                lastPartialIndex = event.partial_image_index;
                onPartial!({ index: event.partial_image_index, total: OPENAI_PARTIAL_IMAGE_COUNT, pixels: partialPixels });
              }
            } catch { /* Malformed partial frames are ignored; only the completed frame settles the candidate. */ }
            return;
          }
          if (event.type === 'image_edit.completed') {
            receiveUsage(event.usage, OPENAI_PARTIAL_IMAGE_COUNT);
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
        const payload = await boundedJson(response, MAX_IMAGE_PROVIDER_RESPONSE_BYTES * count);
        if (isRecord(payload)) receiveUsage(payload.usage, streamPartials ? OPENAI_PARTIAL_IMAGE_COUNT : 0);
        if (!isRecord(payload) || !Array.isArray(payload.data) || payload.data.length !== count) throw new ImageServiceFailure('invalid', 'sent');
        rawImages = payload.data.map((data: unknown) => isRecord(data) && validString(data.b64_json, MAX_IMAGE_PROVIDER_RESPONSE_BYTES, 1)
          ? providerPngBytes(data.b64_json, carrierWidth, carrierHeight)
          : null);
      }
      if (signal.aborted) {
        const evidences = buildEvidences();
        const failure = new ImageServiceFailure('unknown', 'sent', 'Image edit stopped after dispatch; usage settled.', undefined, undefined, receipts[0], receipts);
        attachAdapterSettlementEvidence(failure, evidences[0]!);
        attachAdapterBatchSettlementEvidence(failure, evidences);
        throw failure;
      }
      const evidences = buildEvidences();
      return await Promise.all(rawImages.map((imageBytes, ordinal) => runWorkerRaster(upstreamAbort.signal, async (): Promise<GeneralImageServiceResult> => {
        if (imageBytes === null) throw new ImageServiceFailure('invalid', 'sent', 'The image service did not return a same-dimension PNG result.');
        const decoded = await decodePngPixels(imageBytes);
        // Every carrier re-renders through the model; structurally unedited areas regain source detail.
        let restored: ReturnType<typeof restoreGenerativeDetail>;
        let guarded: ReturnType<typeof guardGenerativeDetail>;
        let finalPixels: Uint8Array;
        if (focus && windowSource && windowMask) {
          const mapped = mapGeminiFullFrame(decoded.data, focus.mapping);
          const pasted = pasteGeminiFullFrame(mapped, windowSource, windowMask, focus.width, focus.height, 0);
          mapped.fill(0);
          restored = restoreGenerativeDetail(windowSource, pasted, windowMask, focus.width, focus.height, generativePreservationMode(request.prompt), { prompt: request.prompt });
          guarded = guardGenerativeDetail(windowSource, restored.pixels, focus.width, focus.height, { prompt: request.prompt, mask: windowMask });
          finalPixels = pasteGeminiFocusWindow(guarded.pixels, sourcePixels, localMask!, focus);
        } else {
          restored = restoreGenerativeDetail(sourcePixels, cropAndRestore(decoded.data, sourcePixels, localMask, request.source.width, request.source.height, geometry), localMask, request.source.width, request.source.height, generativePreservationMode(request.prompt), { prompt: request.prompt });
          guarded = guardGenerativeDetail(sourcePixels, restored.pixels, request.source.width, request.source.height, { prompt: request.prompt, mask: localMask });
          finalPixels = guarded.pixels;
        }
        const pixels = encodeGeneralImagePixels(request.source.width, request.source.height, finalPixels);
        if (pixels === null) throw new ImageServiceFailure('invalid', 'sent', 'The image service returned invalid pixel data.');
        const baseMeasurements = { ...(focus ? geminiFocusWindowMeasurements(focus) : {}), ...restored.measurements, ...guarded.measurements };
        const result: GeneralImageServiceResult = {
          pixels,
          summary: guarded.fact ? `External image-edit candidate received. ${guarded.fact}` : 'External image-edit candidate received.', measurements: baseMeasurements, ...receipts[ordinal]!,
          // Native n results share request-level usage; cost is allocated evenly with the remainder in the first arms.
          ...(usage && actual !== null ? { usage, measurements: { ...baseMeasurements, usageRequestImages: count, usageRequestCostMicros: actual } } : {}),
        };
        return attachAdapterSettlementEvidence(result, evidences[ordinal]!);
      })));
    } catch (error) {
      const failure = error instanceof ImageServiceFailure ? error : new ImageServiceFailure('invalid', 'sent');
      const evidences = buildEvidences();
      const wrapped = new ImageServiceFailure(failure.kind, failure.dispatch, failure.message, failure.diagnostic, failure.reason, receipts[0], receipts);
      attachAdapterSettlementEvidence(wrapped, evidences[0]!);
      attachAdapterBatchSettlementEvidence(wrapped, evidences);
      throw wrapped;
    } finally {
      clearTimeout(upstreamTimer);
    }
  }
  return {
    ...(key ? createImageVariantSelectorProvider({ key, fetcher, routing }) : {}),
    async status(signal) {
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      let modelRouting = unavailablePolicy; let providerReady = false;
      if (key) {
        try { modelRouting = await routing(signal); providerReady = true; }
        catch (error) { if (signal.aborted) throw error; }
      }
      return {
        version: GENERAL_IMAGE_PROTOCOL, workerId: options.workerId, runtime: 'ready', provider: 'openai', model: modelRouting.routine.model, modelRouting,
        providerReady,
        collectionSelection: { version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, ready: providerReady },
        imageService: providerReady && imageService !== null
          ? { provider: 'openai', model: imageService.model?.trim() || DEFAULT_IMAGE_MODEL, executionRevision: OPENAI_IMAGE_EXECUTION_REVISION, maxCostMicrosPerCall: imageService.maxCostMicrosPerCall }
          : null,
      };
    },
    async propose(request, signal, deadlineAt) {
      const active = () => { if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new DOMException('The operation was aborted.', 'AbortError'); };
      active();
      if (!key) throw new Error('The configured model provider is unavailable.');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageModelContract(request));
      // Cache-prefix order (stable metadata, previews, per-turn metadata, per-turn guidance) comes from the contract.
      const content: Array<Record<string, string>> = generalImageModelInputParts(contract).map((part): Record<string, string> => 'text' in part ? { type: 'input_text', text: part.text } : { type: 'input_image', image_url: part.image, detail: part.detail ?? 'high' });
      let modelRouting: GeneralImageModelRoutingPolicy;
      try { modelRouting = await routing(deadlineAt === undefined ? signal : AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(60_000, deadlineAt - Date.now())))])); }
      catch (error) { if (signal.aborted) throw error; active(); throw new GeneralImageModelTurnError('provider-refused', null, 'model routing could not be read', 'provider-unavailable'); }
      active();
      if (!matchesProviderRoutingPolicy(request, modelRouting.policyId) || (request.role === 'critic' ? !['critic', 'expert-critic'].includes(request.routing.route) : !['routine', 'repair'].includes(request.routing.route))) throw new GeneralImageModelTurnError('provider-refused', null, 'the request names a different routing policy or route than the worker serves');
      const selected = modelRouting[request.routing.route];
      const body = { model: selected.model, ...(selected.reasoningEffort ? { reasoning: { effort: selected.reasoningEffort } } : {}), instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_proposal', strict: true, schema: contract.schema } }, max_output_tokens: modelRouting.maxOutputTokens, service_tier: 'default', store: false, ...generalImagePromptCacheField(request.role, request.routing.route, request.taskId) };
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      let countValue: unknown;
      let countStatus: number | null = null;
      try {
        countValue = await requestProviderPreflight({ operation: { kind: 'input-token-count', key, body: JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text }) }, fetcher, signal, deadlineAt, maximumResponseBytes: 65_536, observe: attempt => { if (attempt.httpStatus !== null) countStatus = attempt.httpStatus; } });
      } catch (error) { if (signal.aborted) throw error; active(); throw new GeneralImageModelTurnError('provider-refused', null, `the input token count request failed${countStatus === null ? ' before a response' : ` with HTTP ${String(countStatus)}`}; the request carried ${String(content.filter(part => part.type === 'input_image').length)} images`, generalImageModelRefusalCauseForStatus(countStatus)); }
      if (!isRecord(countValue) || !finiteInteger(countValue.input_tokens, 0, modelRouting.maxInputTokens)) throw new GeneralImageModelTurnError('provider-refused', null, `the request is ${isRecord(countValue) && typeof countValue.input_tokens === 'number' ? String(countValue.input_tokens) : 'an unknown number of'} input tokens; the limit is ${String(modelRouting.maxInputTokens)}`, isRecord(countValue) && typeof countValue.input_tokens === 'number' && countValue.input_tokens > modelRouting.maxInputTokens ? 'request-too-large' : null);
      const reservedMicros = upperModelCostMicros(selected.model, countValue.input_tokens, modelRouting.maxOutputTokens);
      if (reservedMicros > selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused', null, `this call would reserve ${String(reservedMicros)} micro-dollars; the per-call limit is ${String(selected.maxCostMicrosPerCall)}`, 'call-over-limit');
      if (reservedMicros > request.maxModelCostMicros) throw new GeneralImageModelTurnError('provider-refused', null, `this call would reserve ${String(reservedMicros)} micro-dollars; the task has ${String(request.maxModelCostMicros)} left`, 'allowance-exhausted');
      active();
      const send = () => fetcher(OPENAI_RESPONSES_ENDPOINT, {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt === undefined ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : deadlineAt - Date.now()))]), redirect: 'error', headers, body: JSON.stringify(body),
      });
      // A failure before any response is an unreachable service; nothing came back to bill against, and the ceiling stays charged.
      const sendOrRefuse = async () => { try { return await send(); } catch (error) { if (signal.aborted) throw error; active(); throw new GeneralImageModelTurnError('provider-refused', null, 'the model request failed before a response', 'provider-unavailable'); } };
      let response = await sendOrRefuse();
      // A 429 is a rate refusal: nothing was generated or billed, so one resend after the provider's stated wait is not a paid retry.
      // Every other failure stays single-shot, because it may have run.
      if (response.status === 429) {
        const stated = Number(response.headers.get('retry-after')), waitMs = Number.isFinite(stated) && stated >= 0 ? Math.min(stated * 1000, RATE_RETRY_MAX_WAIT_MS) : RATE_RETRY_DEFAULT_WAIT_MS;
        if (deadlineAt === undefined || Date.now() + waitMs + RATE_RETRY_MIN_REMAINING_MS < deadlineAt) {
          await response.body?.cancel();
          await new Promise<void>((resolve, reject) => { const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, waitMs); const stop = () => { clearTimeout(timer); reject(new DOMException('The operation was aborted.', 'AbortError')); }; signal.addEventListener('abort', stop, { once: true }); });
          active();
          response = await sendOrRefuse();
        }
      }
      if (!response.ok) {
        if (response.status === 400 || response.status === 404) {
          try {
            const failure = await boundedJson(response, 65_536);
            if (isRecord(failure) && isRecord(failure.error) && failure.error.code === 'model_not_found') resolution = null;
          } catch { /* An uncertain error never triggers another generation. */ }
        } else await response.body?.cancel();
        throw new GeneralImageModelTurnError('provider-refused', null, `the model request failed with HTTP ${String(response.status)}`, generalImageModelRefusalCauseForStatus(response.status));
      }
      let payload: unknown;
      try { payload = await boundedJson(response); }
      catch (error) {
        if (signal.aborted || error instanceof DOMException) throw error;
        if (error instanceof SyntaxError) throw new GeneralImageModelTurnError('invalid-json');
        throw new GeneralImageModelTurnError('provider-refused');
      }
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      if (!isRecord(payload) || payload.model !== selected.model || (payload.status !== 'completed' && payload.status !== 'incomplete') || (payload.service_tier !== undefined && payload.service_tier !== 'default')) throw new GeneralImageModelTurnError('provider-refused');
      const usage = parseProviderUsage(payload.usage, selected.model, countValue.input_tokens, modelRouting.maxOutputTokens);
      if (payload.usage !== undefined && usage === null) throw new GeneralImageModelTurnError('provider-refused');
      const receipt: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: modelRouting.policyId, route: request.routing.route, model: selected.model, reservedMicros: usage && payload.service_tier === 'default' ? reservedMicros : selected.maxCostMicrosPerCall, usage: payload.service_tier === 'default' ? usage : null };
      const failureReason = responseFailureReason(payload);
      if (failureReason !== null) throw new GeneralImageModelTurnError(failureReason, receipt);
      const outputText = extractOutputText(payload);
      if (outputText === null) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(outputText) as unknown; } catch { throw new GeneralImageModelTurnError('invalid-json', receipt); }
      let proposal: GeneralImageProposal;
      try { proposal = validateGeneralImageModelProposal(parsed, request); }
      catch (error) { if (error instanceof GeneralImageModelTurnError) throw new GeneralImageModelTurnError(error.reason, receipt, error.detail, error.refusalCause); throw error; }
      return { proposal, receipt };
    },
    async selectRepresentative(request, signal) {
      const active = () => { if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError'); };
      active();
      if (!key) throw new GeneralImageModelTurnError('provider-refused');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageCollectionSampleModelContract(request));
      const sample = request.sampleContext !== undefined;
      if (sample && (!resolution || !resolution.settled)) throw new GeneralImageModelTurnError('provider-refused');
      const policy = await routing(signal);
      active();
      const selected = policy.routine;
      if (request.routingPolicyId !== policy.policyId || request.model !== selected.model || request.modelCeilingMicros !== selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      const content = [{ type: 'input_text', text: contract.metadata }, { type: 'input_text', text: contract.preview.metadata }, { type: 'input_image', image_url: contract.preview.dataUrl, detail: 'high' }];
      const body = { model: selected.model, ...(selected.reasoningEffort ? { reasoning: { effort: selected.reasoningEffort } } : {}), instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_cohort_selection', strict: true, schema: contract.schema } }, max_output_tokens: policy.maxOutputTokens, service_tier: 'default', store: false, ...generalImagePromptCacheField('cohort-selection', 'routine', request.selectionId) };
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      const count = await requestProviderPreflight({ operation: { kind: 'input-token-count', key, body: JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text }) }, fetcher, signal, maximumResponseBytes: 65_536 });
      active();
      if (!isRecord(count) || !finiteInteger(count.input_tokens, 0, policy.maxInputTokens) || upperModelCostMicros(selected.model, count.input_tokens, policy.maxOutputTokens) > selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      const hold: GeneralImageModelReceipt = { taskId: request.selectionId, intentEpoch: 0, policyId: policy.policyId, route: 'routine', model: selected.model, reservedMicros: selected.maxCostMicrosPerCall, usage: null };
      let payload: unknown;
      try {
        const response = await fetcher(OPENAI_RESPONSES_ENDPOINT, { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]), redirect: 'error', headers, body: JSON.stringify(body) });
        if (!sample) active();
        if (!response.ok) { await response.body?.cancel(); throw new GeneralImageModelTurnError('provider-refused', sample ? hold : undefined); }
        payload = await boundedJson(response);
      } catch (error) {
        if (!sample || error instanceof GeneralImageModelTurnError) throw error;
        throw new GeneralImageModelTurnError(error instanceof SyntaxError ? 'invalid-json' : 'provider-refused', hold);
      }
      if (!sample) active();
      if (!isRecord(payload) || payload.model !== selected.model || (!sample && payload.status !== 'completed') || payload.service_tier !== 'default') throw new GeneralImageModelTurnError('provider-refused', sample ? hold : undefined);
      const usage = parseProviderUsage(payload.usage, selected.model, count.input_tokens, policy.maxOutputTokens)
        ?? (sample ? collectionRepairUsageOverage(payload.usage, 'openai', (input, output) => upperModelCostMicros(selected.model, input, output)) : null);
      const receipt: GeneralImageModelReceipt = { ...hold, usage };
      if (!usage || (sample && (usage.inputTokens > count.input_tokens || usage.outputTokens > policy.maxOutputTokens || usage.estimatedCostMicros > selected.maxCostMicrosPerCall)) || responseFailureReason(payload) !== null) throw new GeneralImageModelTurnError('provider-refused', sample ? receipt : undefined);
      if (sample && signal.aborted) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!closedSelectionOutput(payload)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const output = extractOutputText(payload);
      if (output === null) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(output) as unknown; } catch { return { decision: null, receipt }; }
      const decision = validateGeneralImageCollectionSampleModelDecision(parsed, request);
      if (sample && decision === null && isRecord(parsed) && parsed.kind === 'uncertain') throw new GeneralImageModelTurnError('provider-refused', receipt);
      active();
      return { decision, receipt };
    },
    async proposeCollectionRepair(request, signal, deadlineAt) {
      const active = () => { if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new DOMException('The operation was aborted.', 'AbortError'); };
      active();
      if (!key) throw new GeneralImageModelTurnError('provider-refused');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageCollectionRepairModelContract(request));
      const policy = await routing(AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(60_000, deadlineAt - Date.now())))]));
      active();
      const selected = policy.routine;
      if (request.routingPolicyId !== policy.policyId || request.model !== selected.model || request.modelCeilingMicros !== selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      const content: Array<Record<string, string>> = [{ type: 'input_text', text: contract.metadata }];
      for (const preview of contract.previews) content.push({ type: 'input_text', text: preview.metadata }, { type: 'input_image', image_url: preview.dataUrl, detail: 'high' });
      const body = { model: selected.model, ...(selected.reasoningEffort ? { reasoning: { effort: selected.reasoningEffort } } : {}), instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_collection_repair', strict: true, schema: contract.schema } }, max_output_tokens: policy.maxOutputTokens, service_tier: 'default', store: false, ...generalImagePromptCacheField('collection-repair', 'routine', request.taskId) };
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      const count = await requestProviderPreflight({ operation: { kind: 'input-token-count', key, body: JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text }) }, fetcher, signal, deadlineAt, maximumResponseBytes: 65_536 });
      active();
      if (!isRecord(count) || !finiteInteger(count.input_tokens, 0, policy.maxInputTokens) || upperModelCostMicros(selected.model, count.input_tokens, policy.maxOutputTokens) > selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      const hold: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: 'routine', model: selected.model, reservedMicros: selected.maxCostMicrosPerCall, usage: null };
      let payload: unknown;
      try {
        const response = await fetcher(OPENAI_RESPONSES_ENDPOINT, { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt === undefined ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : deadlineAt - Date.now()))]), redirect: 'error', headers, body: JSON.stringify(body) });
        if (!response.ok) { await response.body?.cancel(); throw new GeneralImageModelTurnError('provider-refused', hold); }
        payload = await boundedJson(response);
      } catch (error) {
        if (error instanceof GeneralImageModelTurnError) throw error;
        throw new GeneralImageModelTurnError(error instanceof SyntaxError ? 'invalid-json' : 'provider-refused', hold);
      }
      if (!isRecord(payload) || payload.model !== selected.model || payload.service_tier !== 'default') throw new GeneralImageModelTurnError('provider-refused', hold);
      const usage = parseProviderUsage(payload.usage, selected.model, policy.maxInputTokens, policy.maxOutputTokens) ?? collectionRepairUsageOverage(payload.usage, 'openai', (input, output) => upperModelCostMicros(selected.model, input, output));
      const receipt: GeneralImageModelReceipt = { ...hold, usage };
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!usage || usage.inputTokens > policy.maxInputTokens || usage.outputTokens > policy.maxOutputTokens || usage.estimatedCostMicros > selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const failure = responseFailureReason(payload);
      if (failure !== null) throw new GeneralImageModelTurnError(failure, receipt);
      if (!closedSelectionOutput(payload)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const output = extractOutputText(payload);
      if (output === null) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(output) as unknown; } catch { return { proposal: null, receipt }; }
      const decision = validateGeneralImageCollectionRepairModelDecision(parsed, request);
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      return { proposal: decision, receipt };
    },
    imageEdit: async (request, signal, onPartial) => (await editImages(request, 1, signal, onPartial))[0]!,
    imageEditMany: (request, count, signal, onPartial) => editImages(request, count, signal, onPartial),
  };
}
