import { isExactDataRecord } from '@/lib/automation/guards';
import { SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_ENCODERS, SAM31_MODEL_ID, type Sam31Encoder } from './localSamIdentity';

export { SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_ENCODERS, SAM31_MODEL_ID, type Sam31Encoder };
export const SAM31_VERSION = 'sam3.1-selection-v1' as const;
export const SAM31_MAX_PIXELS = 4_194_304;
export const SAM31_MAX_DIMENSION = 8192;
/** The request bound, shared with the browser selection protocol. A text answer can be larger: see SAM31_MAX_RESPONSE_BYTES. */
export const SAM31_MAX_WIRE_BYTES = 48 * 1024 * 1024;
export const SAM31_MAX_PROMPTS = 16;
/** Interactive answers: SAM 3.1 proposes four alternatives for one point or box prompt. */
export const SAM31_MAX_CANDIDATES = 4;
/**
 * Text answers keep up to twelve detections so "all of them" is complete for a shelf of products (six shampoo bottles,
 * eight grocery bags in the cross-check measurement, `.codex/gia-sam-cross-check.md`).
 */
export const SAM31_MAX_TEXT_CANDIDATES = 12;
/** Full-set text union cap before lattice/bank filtering: covers dense multi-tier banks (e.g. 12x4 lockers + wall windows) without unbounded IPC growth. */
export const SAM31_MAX_UNION_INSTANCES = 128;
/** Maximum image fraction a multi-instance text union may cover before refusing runaway full-frame merges. */
export const SAM31_MAX_UNION_AREA_FRACTION = 0.95;
/** One response line: twelve full-size individual masks plus one full-set union mask at the pixel cap, plus 128 KiB for envelope and box metadata. */
export const SAM31_MAX_RESPONSE_BYTES = (SAM31_MAX_TEXT_CANDIDATES + 1) * Math.ceil(SAM31_MAX_PIXELS / 3) * 4 + 131_072;
export const SAM31_MAX_TEXT_CHARACTERS = 120;

export type Sam31Point = readonly [number, number];
export type Sam31Box = readonly [Sam31Point, Sam31Point];
export interface Sam31Source { readonly width: number; readonly height: number; readonly rgbaBase64: string; readonly sha256: string }
export interface Sam31InteractivePrompts { readonly foreground: readonly Sam31Point[]; readonly background: readonly Sam31Point[]; readonly box: Sam31Box | null }
export type Sam31Request =
  | Readonly<{ version: typeof SAM31_VERSION; requestId: string; source: Sam31Source; mode: 'interactive'; prompts: Sam31InteractivePrompts }>
  | Readonly<{ version: typeof SAM31_VERSION; requestId: string; source: Sam31Source; mode: 'text'; text: string }>;
export type Sam31TextRequest = Extract<Sam31Request, { mode: 'text' }>;
export interface Sam31Status {
  readonly version: typeof SAM31_VERSION;
  readonly state: 'ready' | 'unavailable';
  readonly modelId: typeof SAM31_MODEL_ID;
  readonly checkpointSha256: typeof SAM31_CHECKPOINT_SHA256;
  readonly backend: typeof SAM31_BACKEND | null;
  readonly capabilities: readonly ('interactive' | 'text')[];
}
export interface Sam31Mask { readonly alpha8Base64: string; readonly score: number; readonly scoreKind: 'predicted-iou' | 'detector-confidence' }
export interface Sam31AcceptedBox {
  readonly score: number;
  readonly bbox: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly area: number;
}
export interface Sam31AcceptedUnion {
  readonly alpha8Base64: string;
  readonly instances: number;
  readonly minScore: number;
  readonly areaFraction: number;
}
export interface Sam31Response {
  readonly version: typeof SAM31_VERSION;
  readonly requestId: string;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
  readonly modelId: typeof SAM31_MODEL_ID;
  readonly checkpointSha256: typeof SAM31_CHECKPOINT_SHA256;
  readonly backend: typeof SAM31_BACKEND;
  /** The encoder runtime the child reported; absent from answers saved before it was recorded (those were MPS). */
  readonly encoder?: Sam31Encoder;
  readonly mode: 'interactive' | 'text';
  readonly masks: readonly Sam31Mask[];
  /** Text detector count before the returned shortlist cap (SAM31_MAX_TEXT_CANDIDATES); interactive candidates are always complete. */
  readonly detectedCount: number;
  readonly hasMore: boolean;
  /** Union across all accepted text detections (up to SAM31_MAX_UNION_INSTANCES) computed before slicing `masks`. */
  readonly acceptedUnion?: Sam31AcceptedUnion;
  /** Per-instance bounding boxes and scores for every member merged into `acceptedUnion`. */
  readonly acceptedBoxes?: readonly Sam31AcceptedBox[];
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
function count(value: unknown, maximum: number): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maximum; }
function byteLength(value: string): number | null {
  if (!BASE64.test(value) || value.length % 4 !== 0 || (value.indexOf('=') >= 0 && value.indexOf('=') < value.length - (value.endsWith('==') ? 2 : 1))) return null;
  return value.length / 4 * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
}
function point(value: unknown): Sam31Point | null {
  return Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1) ? [value[0] as number, value[1] as number] : null;
}
function prompts(value: unknown): Sam31InteractivePrompts | null {
  const record = exact(value, ['foreground', 'background', 'box']);
  if (!record || !Array.isArray(record.foreground) || !Array.isArray(record.background) || record.foreground.length + record.background.length > SAM31_MAX_PROMPTS) return null;
  const foreground = record.foreground.map(point); const background = record.background.map(point);
  if (foreground.some(value => value === null) || background.some(value => value === null)) return null;
  if (record.box === null) return foreground.length ? { foreground: foreground as Sam31Point[], background: background as Sam31Point[], box: null } : null;
  if (!Array.isArray(record.box) || record.box.length !== 2) return null;
  const first = point(record.box[0]); const second = point(record.box[1]);
  return first && second && first[0] < second[0] && first[1] < second[1] ? { foreground: foreground as Sam31Point[], background: background as Sam31Point[], box: [first, second] } : null;
}
/** A source whose exact bytes already passed the full length and digest checks; used only to skip repeating them. */
export interface Sam31VerifiedSourceOption { readonly verifiedSource?: Sam31Source | null }
/** True when `candidate` is the exact source (dimensions, digest and full base64 string) that was verified before. */
export function isVerifiedSam31Source(candidate: { readonly width: unknown; readonly height: unknown; readonly sha256: unknown; readonly rgbaBase64: unknown }, verified: Sam31Source | null | undefined): boolean {
  return !!verified && candidate.width === verified.width && candidate.height === verified.height && candidate.sha256 === verified.sha256
    && typeof candidate.rgbaBase64 === 'string' && candidate.rgbaBase64.length === verified.rgbaBase64.length && candidate.rgbaBase64 === verified.rgbaBase64;
}
function source(value: unknown, verified?: Sam31Source | null): Sam31Source | null {
  const record = exact(value, ['width', 'height', 'rgbaBase64', 'sha256']);
  if (!record || !count(record.width, SAM31_MAX_DIMENSION) || !count(record.height, SAM31_MAX_DIMENSION) || record.width * record.height > SAM31_MAX_PIXELS || typeof record.rgbaBase64 !== 'string' || typeof record.sha256 !== 'string' || !HEX_256.test(record.sha256)) return null;
  return (isVerifiedSam31Source(record as never, verified) || byteLength(record.rgbaBase64) === record.width * record.height * 4) ? { width: record.width, height: record.height, rgbaBase64: record.rgbaBase64, sha256: record.sha256 } : null;
}
export function parseSam31Request(value: unknown, options?: Sam31VerifiedSourceOption): Sam31Request | null {
  if (!isExactDataRecord(value) || value.version !== SAM31_VERSION || typeof value.requestId !== 'string' || !ID.test(value.requestId)) return null;
  const parsedSource = source(value.source, options?.verifiedSource);
  if (!parsedSource) return null;
  if (value.mode === 'interactive') {
    const record = exact(value, ['version', 'requestId', 'source', 'mode', 'prompts']); const parsedPrompts = record ? prompts(record.prompts) : null;
    return parsedPrompts ? { version: SAM31_VERSION, requestId: value.requestId, source: parsedSource, mode: 'interactive', prompts: parsedPrompts } : null;
  }
  if (value.mode === 'text') {
    const record = exact(value, ['version', 'requestId', 'source', 'mode', 'text']);
    return record && typeof record.text === 'string' && record.text.trim().length > 0 && record.text.length <= SAM31_MAX_TEXT_CHARACTERS ? { version: SAM31_VERSION, requestId: value.requestId, source: parsedSource, mode: 'text', text: record.text.trim() } : null;
  }
  return null;
}
export function parseSam31Status(value: unknown): Sam31Status | null {
  const record = exact(value, ['version', 'state', 'modelId', 'checkpointSha256', 'backend', 'capabilities']);
  if (!record || record.version !== SAM31_VERSION || (record.state !== 'ready' && record.state !== 'unavailable') || record.modelId !== SAM31_MODEL_ID || record.checkpointSha256 !== SAM31_CHECKPOINT_SHA256 || !(record.backend === SAM31_BACKEND || record.backend === null) || !Array.isArray(record.capabilities) || record.capabilities.length !== 2 || record.capabilities[0] !== 'interactive' || record.capabilities[1] !== 'text' || (record.state === 'ready' ? record.backend !== SAM31_BACKEND : record.backend !== null)) return null;
  return { version: SAM31_VERSION, state: record.state, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: record.backend, capabilities: ['interactive', 'text'] };
}
function isBinaryAlphaBase64(value: string, pixelCount: number): boolean {
  if (byteLength(value) !== pixelCount) return false;
  const alpha = atob(value);
  for (let index = 0; index < alpha.length; index += 1) {
    const code = alpha.charCodeAt(index);
    if (code !== 0 && code !== 255) return false;
  }
  return true;
}
function parseAcceptedBox(value: unknown, width: number, height: number): Sam31AcceptedBox | null {
  const record = exact(value, ['score', 'bbox', 'area']);
  if (!record || typeof record.score !== 'number' || !Number.isFinite(record.score) || record.score < 0 || record.score > 1) return null;
  if (typeof record.area !== 'number' || !Number.isSafeInteger(record.area) || record.area < 1 || record.area > width * height) return null;
  const bbox = exact(record.bbox, ['x', 'y', 'width', 'height']);
  if (!bbox) return null;
  const { x, y, width: bw, height: bh } = bbox;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof bw !== 'number' || typeof bh !== 'number'
    || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !Number.isSafeInteger(bw) || !Number.isSafeInteger(bh)
    || x < 0 || y < 0 || bw < 1 || bh < 1 || x + bw > width || y + bh > height || record.area > bw * bh) return null;
  return { score: record.score, bbox: { x, y, width: bw, height: bh }, area: record.area };
}
function parseAcceptedUnion(value: unknown, width: number, height: number): Sam31AcceptedUnion | null {
  const record = exact(value, ['alpha8Base64', 'instances', 'minScore', 'areaFraction']);
  if (!record || typeof record.alpha8Base64 !== 'string' || !isBinaryAlphaBase64(record.alpha8Base64, width * height)) return null;
  if (typeof record.instances !== 'number' || !Number.isSafeInteger(record.instances) || record.instances < 1 || record.instances > SAM31_MAX_UNION_INSTANCES) return null;
  if (typeof record.minScore !== 'number' || !Number.isFinite(record.minScore) || record.minScore < 0 || record.minScore > 1) return null;
  if (typeof record.areaFraction !== 'number' || !Number.isFinite(record.areaFraction) || record.areaFraction <= 0 || record.areaFraction > SAM31_MAX_UNION_AREA_FRACTION + 1e-6) return null;
  return { alpha8Base64: record.alpha8Base64, instances: record.instances, minScore: record.minScore, areaFraction: record.areaFraction };
}
const RESPONSE_KEYS = new Set(['version', 'requestId', 'sourceSha256', 'width', 'height', 'modelId', 'checkpointSha256', 'backend', 'encoder', 'mode', 'masks', 'detectedCount', 'hasMore', 'elapsedMs', 'acceptedUnion', 'acceptedBoxes']);
export function parseSam31Response(value: unknown): Sam31Response | null {
  if (!isExactDataRecord(value) || Object.keys(value).some(key => !RESPONSE_KEYS.has(key)) || value.version !== SAM31_VERSION || typeof value.requestId !== 'string' || !ID.test(value.requestId) || typeof value.sourceSha256 !== 'string' || !HEX_256.test(value.sourceSha256) || !count(value.width, SAM31_MAX_DIMENSION) || !count(value.height, SAM31_MAX_DIMENSION) || value.width * value.height > SAM31_MAX_PIXELS || value.modelId !== SAM31_MODEL_ID || value.checkpointSha256 !== SAM31_CHECKPOINT_SHA256 || value.backend !== SAM31_BACKEND || (value.encoder !== undefined && !(SAM31_ENCODERS as readonly unknown[]).includes(value.encoder)) || (value.mode !== 'interactive' && value.mode !== 'text') || !Array.isArray(value.masks) || value.masks.length > (value.mode === 'text' ? SAM31_MAX_TEXT_CANDIDATES : SAM31_MAX_CANDIDATES) || !Number.isSafeInteger(value.detectedCount) || typeof value.hasMore !== 'boolean') return null;
  const detectedCount = value.detectedCount as number;
  if (detectedCount < value.masks.length || value.hasMore !== (detectedCount > value.masks.length)) return null;
  const scoreKind = value.mode === 'interactive' ? 'predicted-iou' : 'detector-confidence'; const masks: Sam31Mask[] = [];
  for (const raw of value.masks) {
    const mask = exact(raw, ['alpha8Base64', 'score', 'scoreKind']);
    if (!mask || typeof mask.alpha8Base64 !== 'string' || !isBinaryAlphaBase64(mask.alpha8Base64, value.width * value.height) || typeof mask.score !== 'number' || !Number.isFinite(mask.score) || mask.score < 0 || mask.score > 1 || mask.scoreKind !== scoreKind) return null;
    masks.push({ alpha8Base64: mask.alpha8Base64, score: mask.score, scoreKind });
  }
  const hasUnion = value.acceptedUnion !== undefined || value.acceptedBoxes !== undefined;
  let acceptedUnion: Sam31AcceptedUnion | undefined;
  let acceptedBoxes: Sam31AcceptedBox[] | undefined;
  if (hasUnion) {
    if (value.mode !== 'text' || value.acceptedUnion === undefined || !Array.isArray(value.acceptedBoxes) || value.acceptedBoxes.length > SAM31_MAX_UNION_INSTANCES) return null;
    const parsedUnion = parseAcceptedUnion(value.acceptedUnion, value.width, value.height);
    if (!parsedUnion || value.acceptedBoxes.length !== parsedUnion.instances) return null;
    const parsedBoxes: Sam31AcceptedBox[] = [];
    for (const rawBox of value.acceptedBoxes) {
      const boxItem = parseAcceptedBox(rawBox, value.width, value.height);
      if (!boxItem) return null;
      parsedBoxes.push(boxItem);
    }
    acceptedUnion = parsedUnion;
    acceptedBoxes = parsedBoxes;
  }
  const elapsed = exact(value.elapsedMs, ['encode', 'decode']);
  if (!elapsed || typeof elapsed.encode !== 'number' || typeof elapsed.decode !== 'number' || !Number.isFinite(elapsed.encode) || !Number.isFinite(elapsed.decode) || elapsed.encode < 0 || elapsed.decode < 0 || elapsed.encode > 90_000 || elapsed.decode > 90_000) return null;
  if (value.mode === 'interactive' && (masks.length < 1 || detectedCount !== masks.length || value.hasMore)) return null;
  return { version: SAM31_VERSION, requestId: value.requestId, sourceSha256: value.sourceSha256, width: value.width, height: value.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND, ...(value.encoder === undefined ? {} : { encoder: value.encoder as Sam31Encoder }), mode: value.mode, masks, detectedCount, hasMore: value.hasMore, ...(acceptedUnion && acceptedBoxes ? { acceptedUnion, acceptedBoxes } : {}), elapsedMs: { encode: elapsed.encode, decode: elapsed.decode } };
}
