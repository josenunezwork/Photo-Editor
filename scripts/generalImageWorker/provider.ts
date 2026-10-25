/**
 * Node-only model and optional image-edit broker for the General Image worker.
 * It translates bounded task data into provider requests; it never publishes a
 * result or gives generated programs a network path.
 */
import { Buffer } from 'node:buffer';

import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, generalImageByteLength } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageProposal } from '@/lib/automation/generalImage/protocol';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageProposal,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';

const OPENAI_RESPONSES_ENDPOINT = 'https://api.openai.com/v1/responses';
const OPENAI_IMAGES_EDITS_ENDPOINT = 'https://api.openai.com/v1/images/edits';
const DEFAULT_MODEL = 'gpt-5-mini';
const DEFAULT_IMAGE_MODEL = 'gpt-image-2.5-sunburst';
const MAX_PROVIDER_RESPONSE_BYTES = 512 * 1024;
const MAX_IMAGE_PROVIDER_RESPONSE_BYTES = GENERAL_IMAGE_MAX_WIRE_BYTES;
const MAX_PREVIEW_DATA_URL_CHARACTERS = 8 * 1024 * 1024;
const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const OPENAI_IMAGE_MAX_WIDTH = 3840;
const OPENAI_IMAGE_MAX_HEIGHT = 2160;

export interface GeneralImageProviderBackend {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal): Promise<GeneralImageProposal>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
}

export interface GeneralImageProviderEnvironment {
  readonly OPENAI_API_KEY?: string;
}

export interface GeneralImageImageServiceConfiguration {
  readonly maxCostMicrosPerCall: number;
  readonly model?: string;
}

export interface GeneralImageProviderOptions {
  readonly environment: GeneralImageProviderEnvironment;
  readonly fetcher?: typeof fetch;
  readonly imageService?: GeneralImageImageServiceConfiguration | null;
  readonly model?: string;
  readonly workerId: string;
}

function validString(value: unknown, maximum: number, minimum = 0): value is string {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

function finiteInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function proposalAllowedForRole(proposal: GeneralImageProposal, role: GeneralImageModelRequest['role']): boolean {
  return role === 'critic' ? proposal.kind === 'critique' : proposal.kind !== 'critique';
}

function dataUrl(value: string): string | null {
  return value.length <= MAX_PREVIEW_DATA_URL_CHARACTERS
    && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
    ? value
    : null;
}

function instructions(role: GeneralImageModelRequest['role']): string {
  if (role === 'critic') {
    return 'You are the independent critic for a bounded image-editing task. Return exactly one JSON object. Evaluate only the supplied request, previews, journal, and measurements. Choose accept only when the candidate meets the stated goal and preservation evidence; otherwise choose revise or reject. You cannot publish, invoke tools, browse, or assume omitted pixels.';
  }
  return 'You are a planner for a bounded image-editing task. Return exactly one JSON object. You may propose a deterministic Python experiment, an explicitly allowed image-edit request, one focused question, or a factual finish. Prefer deterministic code for precise placement, compositing, masking, geometry, color matching, cleanup, and measurement. Use image editing only when enabled and necessary. A Python program must define edit(images, context) and return {pixels: numpy uint8 HxWx4, summary: string, measurements: numeric dict}. It has no network, files, packages, editor controls, or publication authority.';
}

function responseSchema(role: GeneralImageModelRequest['role']): Record<string, unknown> {
  const plannerKinds = ['experiment', 'image-edit', 'question', 'finish'];
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      kind: { type: 'string', enum: role === 'critic' ? ['critique'] : plannerKinds },
      program: { type: 'string' }, explanation: { type: 'string' }, prompt: { type: 'string' },
      sourceAssetId: { type: 'string' }, maskAssetId: { type: ['string', 'null'] },
      question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } },
      outcome: { type: 'string', enum: ['complete', 'partial', 'unsupported'] }, summary: { type: 'string' },
      unmet: { type: 'array', items: { type: 'string' } }, verdict: { type: 'string', enum: ['accept', 'revise', 'reject'] },
      issues: { type: 'array', items: { type: 'string' } },
    },
    required: role === 'critic' ? ['kind', 'verdict', 'summary', 'issues'] : ['kind'],
  };
}

function requestMetadata(request: GeneralImageModelRequest): string {
  return JSON.stringify({
    taskId: request.taskId, role: request.role, goal: request.goal, assets: request.assets,
    journal: request.journal, feedback: request.feedback, remainingExperiments: request.remainingExperiments,
    imageServicesAllowed: request.imageServicesAllowed,
    previewSharing: request.previews.length > 0,
  });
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

interface ImageEditGeometry { readonly height: number; readonly width: number }

/** GPT Image accepts arbitrary sizes on a 16px grid within a 1:3 to 3:1 ratio. */
function imageEditGeometry(width: number, height: number): ImageEditGeometry | null {
  let paddedWidth = Math.ceil(width / 16) * 16;
  let paddedHeight = Math.ceil(height / 16) * 16;
  if (paddedWidth / paddedHeight < 1 / 3) paddedWidth = Math.ceil(paddedHeight / 3 / 16) * 16;
  if (paddedWidth / paddedHeight > 3) paddedHeight = Math.ceil(paddedWidth / 3 / 16) * 16;
  if (paddedWidth > OPENAI_IMAGE_MAX_WIDTH || paddedHeight > OPENAI_IMAGE_MAX_HEIGHT || generalImageByteLength(paddedWidth, paddedHeight) === null) return null;
  return { width: paddedWidth, height: paddedHeight };
}

function paddedPixels(pixels: Uint8Array, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  const padded = new Uint8Array(geometry.width * geometry.height * 4);
  for (let row = 0; row < sourceHeight; row += 1) {
    padded.set(pixels.subarray(row * sourceWidth * 4, (row + 1) * sourceWidth * 4), row * geometry.width * 4);
  }
  return padded;
}

/** Local masks use nonzero alpha as editable support; GPT Image uses alpha zero as editable support. */
function externalMask(localMask: Uint8Array, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  const external = new Uint8Array(geometry.width * geometry.height * 4);
  external.fill(255);
  for (let row = 0; row < sourceHeight; row += 1) for (let column = 0; column < sourceWidth; column += 1) {
    const offset = (row * sourceWidth + column) * 4;
    external[(row * geometry.width + column) * 4 + 3] = localMask[offset + 3] === 0 ? 255 : 0;
  }
  return external;
}

function cropAndRestore(candidate: Uint8Array, source: Uint8Array, localMask: Uint8Array | null, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  const result = new Uint8Array(source.byteLength);
  for (let row = 0; row < sourceHeight; row += 1) {
    for (let column = 0; column < sourceWidth; column += 1) {
      const sourceOffset = (row * sourceWidth + column) * 4;
      const candidateOffset = (row * geometry.width + column) * 4;
      const editable = localMask === null || localMask[sourceOffset + 3] !== 0;
      result.set(editable ? candidate.subarray(candidateOffset, candidateOffset + 4) : source.subarray(sourceOffset, sourceOffset + 4), sourceOffset);
    }
  }
  return result;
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
  const model = options.model?.trim() || DEFAULT_MODEL;
  const imageService = serviceConfiguration(options.imageService);
  const fetcher = options.fetcher ?? fetch;

  return {
    async status(signal) {
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      return {
        version: GENERAL_IMAGE_PROTOCOL, workerId: options.workerId, runtime: 'ready', provider: 'openai', model,
        providerReady: key.length > 0,
        imageService: key.length > 0 && imageService !== null
          ? { provider: 'openai', model: imageService.model?.trim() || DEFAULT_IMAGE_MODEL, maxCostMicrosPerCall: imageService.maxCostMicrosPerCall }
          : null,
      };
    },
    async propose(request, signal) {
      if (!key) throw new Error('The configured model provider is unavailable.');
      const content: Array<Record<string, string>> = [{ type: 'input_text', text: requestMetadata(request) }];
      for (const preview of request.previews) {
        const imageUrl = dataUrl(preview.dataUrl);
        if (imageUrl === null) throw new Error('A shared preview was invalid.');
        content.push({ type: 'input_text', text: 'Preview ' + preview.assetId + ' (' + preview.role + ', ' + preview.width + 'x' + preview.height + ')' });
        content.push({ type: 'input_image', image_url: imageUrl, detail: 'high' });
      }
      const response = await fetcher(OPENAI_RESPONSES_ENDPOINT, {
        method: 'POST', signal,
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, instructions: instructions(request.role), input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_proposal', strict: false, schema: responseSchema(request.role) } }, max_output_tokens: 8192 }),
      });
      if (!response.ok) throw new Error('The model provider rejected the task.');
      const outputText = extractOutputText(await boundedJson(response));
      if (outputText === null) throw new Error('The model provider did not return a usable proposal.');
      let parsed: unknown;
      try { parsed = JSON.parse(outputText) as unknown; } catch { throw new Error('The model provider returned malformed proposal JSON.'); }
      const proposal = parseGeneralImageProposal(parsed);
      if (proposal === null || !proposalAllowedForRole(proposal, request.role)) throw new Error('The model provider returned an inadmissible proposal.');
      return proposal;
    },
    async imageEdit(request, signal) {
      if (!key || imageService === null) throw new Error('The optional image service is unavailable.');
      const configuredCap = imageService.maxCostMicrosPerCall;
      if (!finiteInteger(request.maxCostMicros, configuredCap, Number.MAX_SAFE_INTEGER)) throw new Error('The image service request cannot reserve its disclosed cost ceiling.');
      const geometry = imageEditGeometry(request.source.width, request.source.height);
      const sourcePixels = decodeGeneralImagePixels(request.source);
      const localMask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
      if (geometry === null || sourcePixels === null || (request.mask !== null && localMask === null)) throw new Error('The image service cannot admit these source dimensions.');
      const paddedSource = paddedPixels(sourcePixels, request.source.width, request.source.height, geometry);
      const form = new FormData();
      form.set('model', imageService.model?.trim() || DEFAULT_IMAGE_MODEL);
      form.set('prompt', request.prompt);
      form.set('n', '1');
      form.set('output_format', 'png');
      form.set('size', geometry.width + 'x' + geometry.height);
      form.append('image[]', pngBlob(geometry.width, geometry.height, paddedSource), 'source.png');
      if (localMask !== null) form.set('mask', pngBlob(geometry.width, geometry.height, externalMask(localMask, request.source.width, request.source.height, geometry)), 'mask.png');
      const response = await fetcher(OPENAI_IMAGES_EDITS_ENDPOINT, { method: 'POST', signal, headers: { Authorization: 'Bearer ' + key }, body: form });
      if (!response.ok) throw new Error('The image service request did not complete.');
      const payload = await boundedJson(response, MAX_IMAGE_PROVIDER_RESPONSE_BYTES);
      const data = isRecord(payload) && Array.isArray(payload.data) ? payload.data[0] : null;
      const imageBytes = isRecord(data) && validString(data.b64_json, MAX_IMAGE_PROVIDER_RESPONSE_BYTES, 1)
        ? providerPngBytes(data.b64_json, geometry.width, geometry.height)
        : null;
      if (imageBytes === null) throw new Error('The image service did not return a same-dimension PNG result.');
      const decoded = await decodePngPixels(imageBytes);
      const pixels = encodeGeneralImagePixels(request.source.width, request.source.height, cropAndRestore(decoded.data, sourcePixels, localMask, request.source.width, request.source.height, geometry));
      if (pixels === null) throw new Error('The image service returned invalid pixel data.');
      return {
        pixels,
        summary: 'External image-edit candidate received.', measurements: {}, chargedMicros: configuredCap, costStatus: 'upper-bound',
      };
    },
  };
}
