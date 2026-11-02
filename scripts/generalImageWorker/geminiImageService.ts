import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, type GeneralImageImageResponseDiagnostic } from '@/lib/automation/generalImage/errors';
import { ImageServiceFailure, imageFailureForStatus } from './imageServiceFailure';
/** Node-only, fixed-recipient image editing; source and mask remain task-bound. */
import { Buffer } from 'node:buffer';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodeGeminiJpeg, readGeminiJpegGeometry, GeminiJpegDecodeFailure } from './geminiJpegDecode';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';

const CATALOG = 'https://generativelanguage.googleapis.com/v1beta/models';
const INTERACTIONS = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const REVIEWED_MODEL = 'gemini-nano-banana-2.1';
export const GEMINI_IMAGE_EXECUTION_REVISION = 'gemini-image-jpeg-v2';
export const GEMINI_IMAGE_2K_EXECUTION_REVISION = 'gemini-image-jpeg-2k-v1';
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
  readonly imageSize?: '1K' | '2K';
  readonly maxCostMicrosPerCall: number;
  readonly fetcher?: typeof fetch;
}
export interface GeminiImageService {
  status(signal: AbortSignal): Promise<Readonly<{ provider: 'gemini'; model: string; maxCostMicrosPerCall: number; executionRevision: string }>>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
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
function canvasFor(width: number, height: number, imageSize: '1K' | '2K'): Canvas | null {
  const canvases = imageSize === '2K' ? [{ ratio: '3:2', width: 2528, height: 1696 }] : CANVASES;
  const candidates = canvases.filter(canvas => canvas.width >= width && canvas.height >= height);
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
function crop(candidate: Uint8Array, source: Uint8Array, mask: Uint8Array | null, width: number, height: number, canvas: Canvas, x: number, y: number): Uint8Array {
  const output = new Uint8Array(source);
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const offset = (row * width + column) * 4;
    if (mask && mask[offset + 3] === 0) continue;
    const candidateOffset = ((row + y) * canvas.width + column + x) * 4;
    output[offset] = candidate[candidateOffset] ?? 0;
    output[offset + 1] = candidate[candidateOffset + 1] ?? 0;
    output[offset + 2] = candidate[candidateOffset + 2] ?? 0;
  }
  return output;
}
function responseFailure(reason: Exclude<GeneralImageImageResponseDiagnostic['reason'], 'image-geometry'>): ImageServiceFailure {
  return new ImageServiceFailure('invalid', 'sent', 'Gemini did not return one admitted JPEG image.', { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason });
}
function imageBytes(payload: unknown, model: string, canvas: Canvas): Uint8Array {
  if (!isRecord(payload) || payload.status !== 'completed' || payload.model !== model || !Array.isArray(payload.steps)) throw responseFailure('response-envelope');
  const images: unknown[] = [];
  for (const step of payload.steps) {
    if (!isRecord(step) || typeof step.type !== 'string') throw responseFailure('response-envelope');
    if (step.type === 'thought') continue;
    if (step.type !== 'model_output' || !Array.isArray(step.content)) throw responseFailure('response-envelope');
    for (const item of step.content) if (isRecord(item) && item.type === 'image') images.push(item);
  }
  if (images.length !== 1 || !isRecord(images[0])) throw responseFailure('image-count');
  const image = images[0];
  if (image.thought === true || image.uri !== undefined) throw responseFailure('response-envelope');
  if (image.mime_type !== 'image/jpeg') throw responseFailure('image-mime');
  if (typeof image.data !== 'string' || image.data.length > MAX_RESPONSE_BYTES || image.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw responseFailure('image-encoding');
  const bytes = Buffer.from(image.data, 'base64');
  if (bytes.toString('base64') !== image.data) throw responseFailure('image-encoding');
  const frame = readGeminiJpegGeometry(bytes);
  if (!frame) throw responseFailure('jpeg-profile');
  if (frame.width !== canvas.width || frame.height !== canvas.height) throw new ImageServiceFailure('invalid', 'sent', 'Gemini did not return one admitted JPEG image.', { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason: 'image-geometry', expectedWidth: canvas.width, expectedHeight: canvas.height, observedWidth: frame.width, observedHeight: frame.height });
  return bytes;
}

export function createGeminiImageService(options: GeminiImageServiceOptions): GeminiImageService {
  const imageSize = options.imageSize ?? '1K';
  if (imageSize !== '1K' && imageSize !== '2K') throw new Error('Gemini image size is not admitted.');
  const executionRevision = imageSize === '2K' ? GEMINI_IMAGE_2K_EXECUTION_REVISION : GEMINI_IMAGE_EXECUTION_REVISION;
  const key = options.apiKey.trim();
  const cap = options.maxCostMicrosPerCall;
  if (!key || !Number.isSafeInteger(cap) || cap < GEMINI_IMAGE_MIN_RESERVATION_MICROS || cap > 100_000_000) throw new Error('Gemini image service configuration is unavailable.');
  const fetcher = options.fetcher ?? fetch;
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
  return Object.freeze({
    status,
    async imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult> {
      abortIfNeeded(signal);
      if (!Number.isSafeInteger(request.maxCostMicros) || request.maxCostMicros < cap || typeof request.prompt !== 'string' || !request.prompt.trim() || request.prompt.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) throw new ImageServiceFailure('input', 'notSent', 'Gemini image request is not admitted.');
      const source = decodeGeneralImagePixels(request.source);
      const mask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
      const { width, height } = request.source;
      const canvas = canvasFor(width, height, imageSize);
      if (!source || !canvas || request.mask !== null && (!mask || request.mask.width !== width || request.mask.height !== height)) throw new ImageServiceFailure('input', 'notSent', 'Gemini image dimensions are unsupported.');
      let model: string;
      try { ({ model } = await status(signal)); }
      catch { throw new ImageServiceFailure('model-unavailable', 'notSent'); }
      const x = Math.floor((canvas.width - width) / 2), y = Math.floor((canvas.height - height) / 2);
      const sourceImage = Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data: pad(source, width, height, canvas, x, y) })).toString('base64');
      const input: { type: string; text?: string; mime_type?: string; data?: string }[] = [
        { type: 'text', text: `Edit the first image as requested while preserving its exact alignment. The image is centered on a transparent padded canvas. ${request.prompt}` },
        { type: 'image', mime_type: 'image/png', data: sourceImage },
      ];
      if (mask) input.push({ type: 'text', text: 'The following image is an edit mask: white marks editable areas and black marks protected areas. It is not an image to add to the result.' }, { type: 'image', mime_type: 'image/png', data: Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data: maskGuide(mask, width, height, canvas, x, y) })).toString('base64') });
      abortIfNeeded(signal);
      let response: Response;
      try { response = await fetcher(INTERACTIONS, { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, redirect: 'error', signal,
        body: JSON.stringify({ model, input, store: false, tools: [], generation_config: { max_output_tokens: 4096, thinking_level: 'minimal', tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: canvas.ratio, image_size: imageSize } }) }); }
      catch { throw new ImageServiceFailure('unknown', 'unknown'); }
      if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw imageFailureForStatus(response.status); }
      const payload = await boundedJson(response, MAX_RESPONSE_BYTES, true, signal);
      abortIfNeeded(signal);
      const bytes = imageBytes(payload, model, canvas);
      let decoded: Uint8Array;
      try { decoded = await decodeGeminiJpeg(bytes, canvas.width, canvas.height, signal, imageSize); }
      catch (error) { if (!signal.aborted && error instanceof GeminiJpegDecodeFailure) throw responseFailure('image-decode'); throw error; }
      abortIfNeeded(signal);
      const pixels = encodeGeneralImagePixels(width, height, crop(decoded, source, mask, width, height, canvas, x, y));
      if (!pixels) throw new ImageServiceFailure('invalid', 'sent', 'Gemini returned invalid pixel data.');
      // The decoder verifies the output frame matches the carrier; the fraction measures the source rectangle, not mask or alpha occupancy.
      const measurements = { sourceWidth: width, sourceHeight: height, carrierWidth: canvas.width, carrierHeight: canvas.height,
        carrierSourceX: x, carrierSourceY: y, carrierSourceAreaFraction: width * height / (canvas.width * canvas.height),
        providerOutputWidth: canvas.width, providerOutputHeight: canvas.height, transportResampled: 0 };
      return { pixels, summary: 'External image-edit candidate received.', measurements, chargedMicros: cap, costStatus: 'upper-bound' };
    },
  });
}
