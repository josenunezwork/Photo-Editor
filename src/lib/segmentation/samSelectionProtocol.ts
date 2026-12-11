/**
 * The editor's object-selection wire format for `/v1/sam/status` and `/v1/sam/segment`.
 *
 * It is browser-safe: the paired local worker translates it to and from its native SAM 3.1
 * protocol, which must never enter a browser bundle (`check-segmentation-lazy-boundary`).
 * The parsers share the model identity without importing the native wire format.
 *
 * Identity is truthful (ADR 0098): status and responses name the model that actually ran. Every
 * parser is exact-key and fails closed, so a worker that still speaks an older selection format is
 * refused rather than half-read. Each point list is capped at 16 as well as the total, because the
 * dialog's prompt limit and its copy were built around that cap.
 */
import { isExactDataRecord } from '@/lib/automation/guards';
import { SAM31_MODEL_ID as SAM_SELECTION_MODEL_ID, SAM31_CHECKPOINT_SHA256 as SAM_SELECTION_CHECKPOINT_SHA256 } from './localSamIdentity';

export { SAM_SELECTION_MODEL_ID, SAM_SELECTION_CHECKPOINT_SHA256 };
export const SAM_SELECTION_VERSION = 'sam-selection-v1' as const;
export const SAM_SELECTION_MAX_PIXELS = 4_194_304;
export const SAM_SELECTION_MAX_DIMENSION = 8192;
export const SAM_SELECTION_MAX_WIRE_BYTES = 48 * 1024 * 1024;
export const SAM_SELECTION_MAX_PROMPTS = 16;
export const SAM_SELECTION_MAX_CANDIDATES = 4;

export type SamSelectionPoint = readonly [number, number];
export type SamSelectionBox = readonly [SamSelectionPoint, SamSelectionPoint];
/**
 * An interactive candidate's score is the model's own predicted IoU, not measured accuracy.
 * 'none' means the model gave no score (the desktop shell's one-alpha reply); its score is always 0
 * and is never shown. The paired worker only ever sends 'predicted-iou'.
 */
export type SamSelectionScoreKind = 'predicted-iou' | 'none';

export interface SamSelectionPrompts {
  readonly foreground: readonly SamSelectionPoint[];
  readonly background: readonly SamSelectionPoint[];
  readonly box: SamSelectionBox | null;
}

export interface SamSelectionSource {
  readonly width: number;
  readonly height: number;
  readonly rgbaBase64: string;
  readonly sha256: string;
}

export interface SamSelectionRequest {
  readonly version: typeof SAM_SELECTION_VERSION;
  readonly requestId: string;
  readonly source: SamSelectionSource;
  readonly prompts: SamSelectionPrompts;
}

export interface SamSelectionStatus {
  readonly version: typeof SAM_SELECTION_VERSION;
  readonly state: 'ready' | 'unavailable';
  readonly modelId: typeof SAM_SELECTION_MODEL_ID;
  readonly checkpointSha256: typeof SAM_SELECTION_CHECKPOINT_SHA256;
  readonly backend: 'mps' | null;
}

export interface SamSelectionMask {
  readonly alpha8Base64: string;
  readonly score: number;
  readonly scoreKind: SamSelectionScoreKind;
}

export interface SamSelectionResponse {
  readonly version: typeof SAM_SELECTION_VERSION;
  readonly requestId: string;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
  readonly modelId: typeof SAM_SELECTION_MODEL_ID;
  readonly checkpointSha256: typeof SAM_SELECTION_CHECKPOINT_SHA256;
  readonly backend: 'mps';
  readonly masks: readonly SamSelectionMask[];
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

function point(value: unknown): SamSelectionPoint | null {
  if (!Array.isArray(value) || value.length !== 2 || value.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)) return null;
  return [value[0] as number, value[1] as number];
}

function points(value: unknown): readonly SamSelectionPoint[] | null {
  if (!Array.isArray(value) || value.length > SAM_SELECTION_MAX_PROMPTS) return null;
  const parsed = value.map(point);
  return parsed.some(value => value === null) ? null : parsed as SamSelectionPoint[];
}

function prompts(value: unknown): SamSelectionPrompts | null {
  const record = exact(value, ['foreground', 'background', 'box']);
  if (!record) return null;
  const foreground = points(record.foreground);
  const background = points(record.background);
  if (!foreground || !background || foreground.length + background.length > SAM_SELECTION_MAX_PROMPTS) return null;
  let box: SamSelectionBox | null = null;
  if (record.box !== null) {
    if (!Array.isArray(record.box) || record.box.length !== 2) return null;
    const first = point(record.box[0]); const second = point(record.box[1]);
    if (!first || !second || first[0] >= second[0] || first[1] >= second[1]) return null;
    box = [first, second];
  }
  return foreground.length || box ? { foreground, background, box } : null;
}

function source(value: unknown): SamSelectionSource | null {
  const record = exact(value, ['width', 'height', 'rgbaBase64', 'sha256']);
  if (!record || !count(record.width, SAM_SELECTION_MAX_DIMENSION) || !count(record.height, SAM_SELECTION_MAX_DIMENSION) || record.width * record.height > SAM_SELECTION_MAX_PIXELS || typeof record.rgbaBase64 !== 'string' || typeof record.sha256 !== 'string' || !HEX_256.test(record.sha256)) return null;
  return byteLength(record.rgbaBase64) === record.width * record.height * 4 ? { width: record.width, height: record.height, rgbaBase64: record.rgbaBase64, sha256: record.sha256 } : null;
}

export function parseSamSelectionRequest(value: unknown): SamSelectionRequest | null {
  const record = exact(value, ['version', 'requestId', 'source', 'prompts']);
  if (!record || record.version !== SAM_SELECTION_VERSION || typeof record.requestId !== 'string' || !ID.test(record.requestId)) return null;
  const parsedSource = source(record.source); const parsedPrompts = prompts(record.prompts);
  return parsedSource && parsedPrompts ? { version: SAM_SELECTION_VERSION, requestId: record.requestId, source: parsedSource, prompts: parsedPrompts } : null;
}

export function parseSamSelectionStatus(value: unknown): SamSelectionStatus | null {
  const record = exact(value, ['version', 'state', 'modelId', 'checkpointSha256', 'backend']);
  if (!record || record.version !== SAM_SELECTION_VERSION || (record.state !== 'ready' && record.state !== 'unavailable') || record.modelId !== SAM_SELECTION_MODEL_ID || record.checkpointSha256 !== SAM_SELECTION_CHECKPOINT_SHA256 || !(record.backend === 'mps' || record.backend === null) || (record.state === 'ready' && record.backend !== 'mps') || (record.state === 'unavailable' && record.backend !== null)) return null;
  return { version: SAM_SELECTION_VERSION, state: record.state, modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: record.backend };
}

export function parseSamSelectionResponse(value: unknown): SamSelectionResponse | null {
  const record = exact(value, ['version', 'requestId', 'sourceSha256', 'width', 'height', 'modelId', 'checkpointSha256', 'backend', 'masks', 'elapsedMs']);
  if (!record || record.version !== SAM_SELECTION_VERSION || typeof record.requestId !== 'string' || !ID.test(record.requestId) || typeof record.sourceSha256 !== 'string' || !HEX_256.test(record.sourceSha256) || !count(record.width, SAM_SELECTION_MAX_DIMENSION) || !count(record.height, SAM_SELECTION_MAX_DIMENSION) || record.width * record.height > SAM_SELECTION_MAX_PIXELS || record.modelId !== SAM_SELECTION_MODEL_ID || record.checkpointSha256 !== SAM_SELECTION_CHECKPOINT_SHA256 || record.backend !== 'mps' || !Array.isArray(record.masks) || record.masks.length < 1 || record.masks.length > SAM_SELECTION_MAX_CANDIDATES) return null;
  const masks: SamSelectionMask[] = [];
  for (const raw of record.masks) {
    const mask = exact(raw, ['alpha8Base64', 'score', 'scoreKind']);
    if (!mask || typeof mask.alpha8Base64 !== 'string' || byteLength(mask.alpha8Base64) !== record.width * record.height || typeof mask.score !== 'number' || !Number.isFinite(mask.score) || mask.score < 0 || mask.score > 1 || !(mask.scoreKind === 'predicted-iou' || mask.scoreKind === 'none' && mask.score === 0)) return null;
    const alpha = atob(mask.alpha8Base64);
    for (let index = 0; index < alpha.length; index += 1) {
      const value = alpha.charCodeAt(index);
      if (value !== 0 && value !== 255) return null;
    }
    masks.push({ alpha8Base64: mask.alpha8Base64, score: mask.score, scoreKind: mask.scoreKind });
  }
  const elapsed = exact(record.elapsedMs, ['encode', 'decode']);
  if (!elapsed || typeof elapsed.encode !== 'number' || typeof elapsed.decode !== 'number' || !Number.isFinite(elapsed.encode) || !Number.isFinite(elapsed.decode) || elapsed.encode < 0 || elapsed.decode < 0 || elapsed.encode > 90_000 || elapsed.decode > 90_000) return null;
  return { version: SAM_SELECTION_VERSION, requestId: record.requestId, sourceSha256: record.sourceSha256, width: record.width, height: record.height, modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps', masks, elapsedMs: { encode: elapsed.encode, decode: elapsed.decode } };
}
