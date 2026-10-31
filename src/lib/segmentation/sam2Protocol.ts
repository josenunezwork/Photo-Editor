import { isExactDataRecord } from '@/lib/automation/guards';

export const SAM2_VERSION = 'sam2-selection-v1' as const;
export const SAM2_MODEL_ID = 'sam2.1-hiera-small' as const;
export const SAM2_CHECKPOINT_SHA256 = '6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38' as const;
export const SAM2_MAX_PIXELS = 4_194_304;
export const SAM2_MAX_DIMENSION = 8192;
export const SAM2_MAX_WIRE_BYTES = 48 * 1024 * 1024;
export const SAM2_MAX_PROMPTS = 16;
export const SAM2_MAX_CANDIDATES = 4;

export type Sam2Point = readonly [number, number];
export type Sam2Box = readonly [Sam2Point, Sam2Point];

export interface Sam2Prompts {
  readonly foreground: readonly Sam2Point[];
  readonly background: readonly Sam2Point[];
  readonly box: Sam2Box | null;
}

export interface Sam2Source {
  readonly width: number;
  readonly height: number;
  readonly rgbaBase64: string;
  readonly sha256: string;
}

export interface Sam2Request {
  readonly version: typeof SAM2_VERSION;
  readonly requestId: string;
  readonly source: Sam2Source;
  readonly prompts: Sam2Prompts;
}

export interface Sam2Status {
  readonly version: typeof SAM2_VERSION;
  readonly state: 'ready' | 'unavailable';
  readonly modelId: typeof SAM2_MODEL_ID;
  readonly checkpointSha256: typeof SAM2_CHECKPOINT_SHA256;
  readonly backend: 'mps' | null;
}

export interface Sam2Mask {
  readonly alpha8Base64: string;
  readonly confidence: number;
}

export interface Sam2Response {
  readonly version: typeof SAM2_VERSION;
  readonly requestId: string;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
  readonly modelId: typeof SAM2_MODEL_ID;
  readonly checkpointSha256: typeof SAM2_CHECKPOINT_SHA256;
  readonly backend: 'mps';
  readonly masks: readonly Sam2Mask[];
  readonly elapsedMs: Readonly<{ encode: number; decode: number }>;
}

const HEX_256 = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function exact(value: unknown, required: readonly string[]): Record<string, unknown> | null {
  if (!isExactDataRecord(value)) return null;
  const keys = Object.keys(value);
  return keys.length === required.length && required.every(key => Object.hasOwn(value, key)) ? value : null;
}

function count(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maximum;
}

function byteLength(value: string): number | null {
  if (!BASE64.test(value) || value.length % 4 !== 0 || value.indexOf('=') >= 0 && value.indexOf('=') < value.length - (value.endsWith('==') ? 2 : 1)) return null;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return value.length / 4 * 3 - padding;
}

function point(value: unknown): Sam2Point | null {
  if (!Array.isArray(value) || value.length !== 2 || value.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)) return null;
  return [value[0] as number, value[1] as number];
}

function points(value: unknown): readonly Sam2Point[] | null {
  if (!Array.isArray(value) || value.length > SAM2_MAX_PROMPTS) return null;
  const parsed = value.map(point);
  return parsed.some(value => value === null) ? null : parsed as Sam2Point[];
}

function prompts(value: unknown): Sam2Prompts | null {
  const record = exact(value, ['foreground', 'background', 'box']);
  if (!record) return null;
  const foreground = points(record.foreground);
  const background = points(record.background);
  if (!foreground || !background || foreground.length + background.length > SAM2_MAX_PROMPTS) return null;
  let box: Sam2Box | null = null;
  if (record.box !== null) {
    if (!Array.isArray(record.box) || record.box.length !== 2) return null;
    const first = point(record.box[0]); const second = point(record.box[1]);
    if (!first || !second || first[0] >= second[0] || first[1] >= second[1]) return null;
    box = [first, second];
  }
  return foreground.length || box ? { foreground, background, box } : null;
}

function source(value: unknown): Sam2Source | null {
  const record = exact(value, ['width', 'height', 'rgbaBase64', 'sha256']);
  if (!record || !count(record.width, SAM2_MAX_DIMENSION) || !count(record.height, SAM2_MAX_DIMENSION) || record.width * record.height > SAM2_MAX_PIXELS || typeof record.rgbaBase64 !== 'string' || typeof record.sha256 !== 'string' || !HEX_256.test(record.sha256)) return null;
  return byteLength(record.rgbaBase64) === record.width * record.height * 4 ? { width: record.width, height: record.height, rgbaBase64: record.rgbaBase64, sha256: record.sha256 } : null;
}

export function parseSam2Request(value: unknown): Sam2Request | null {
  const record = exact(value, ['version', 'requestId', 'source', 'prompts']);
  if (!record || record.version !== SAM2_VERSION || typeof record.requestId !== 'string' || !ID.test(record.requestId)) return null;
  const parsedSource = source(record.source); const parsedPrompts = prompts(record.prompts);
  return parsedSource && parsedPrompts ? { version: SAM2_VERSION, requestId: record.requestId, source: parsedSource, prompts: parsedPrompts } : null;
}

export function parseSam2Status(value: unknown): Sam2Status | null {
  const record = exact(value, ['version', 'state', 'modelId', 'checkpointSha256', 'backend']);
  if (!record || record.version !== SAM2_VERSION || (record.state !== 'ready' && record.state !== 'unavailable') || record.modelId !== SAM2_MODEL_ID || record.checkpointSha256 !== SAM2_CHECKPOINT_SHA256 || !(record.backend === 'mps' || record.backend === null) || (record.state === 'ready' && record.backend !== 'mps') || (record.state === 'unavailable' && record.backend !== null)) return null;
  return { version: SAM2_VERSION, state: record.state, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: record.backend };
}

export function parseSam2Response(value: unknown): Sam2Response | null {
  const record = exact(value, ['version', 'requestId', 'sourceSha256', 'width', 'height', 'modelId', 'checkpointSha256', 'backend', 'masks', 'elapsedMs']);
  if (!record || record.version !== SAM2_VERSION || typeof record.requestId !== 'string' || !ID.test(record.requestId) || typeof record.sourceSha256 !== 'string' || !HEX_256.test(record.sourceSha256) || !count(record.width, SAM2_MAX_DIMENSION) || !count(record.height, SAM2_MAX_DIMENSION) || record.width * record.height > SAM2_MAX_PIXELS || record.modelId !== SAM2_MODEL_ID || record.checkpointSha256 !== SAM2_CHECKPOINT_SHA256 || record.backend !== 'mps' || !Array.isArray(record.masks) || record.masks.length < 1 || record.masks.length > SAM2_MAX_CANDIDATES) return null;
  const masks: Sam2Mask[] = [];
  for (const raw of record.masks) {
    const mask = exact(raw, ['alpha8Base64', 'confidence']);
    if (!mask || typeof mask.alpha8Base64 !== 'string' || byteLength(mask.alpha8Base64) !== record.width * record.height || typeof mask.confidence !== 'number' || !Number.isFinite(mask.confidence) || mask.confidence < 0 || mask.confidence > 1) return null;
    const alpha = atob(mask.alpha8Base64);
    for (let index = 0; index < alpha.length; index += 1) {
      const value = alpha.charCodeAt(index);
      if (value !== 0 && value !== 255) return null;
    }
    masks.push({ alpha8Base64: mask.alpha8Base64, confidence: mask.confidence });
  }
  const elapsed = exact(record.elapsedMs, ['encode', 'decode']);
  if (!elapsed || typeof elapsed.encode !== 'number' || typeof elapsed.decode !== 'number' || !Number.isFinite(elapsed.encode) || !Number.isFinite(elapsed.decode) || elapsed.encode < 0 || elapsed.decode < 0 || elapsed.encode > 90_000 || elapsed.decode > 90_000) return null;
  return { version: SAM2_VERSION, requestId: record.requestId, sourceSha256: record.sourceSha256, width: record.width, height: record.height, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks, elapsedMs: { encode: elapsed.encode, decode: elapsed.decode } };
}
