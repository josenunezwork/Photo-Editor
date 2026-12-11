import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImageBytes } from './pixels';
import { parseGeneralImagePixels } from './protocol';
import {
  SCENE_MODEL_GRID,
  SCENE_POINT_PROMPT_MAX_POINTS,
  type SceneNormalizedBox,
  type SceneNormalizedPoint,
  type ScenePixelBox,
  type ScenePointPrompt,
  type SceneRawSegmentMask,
} from './sceneModelTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels } from './types';

export type GeneralImageSceneSamRequest =
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      kind: 'segment-text';
      source: GeneralImagePixels;
      sourceSha256: string;
      text: string;
    }>
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      kind: 'segment-box';
      source: GeneralImagePixels;
      sourceSha256: string;
      box: SceneNormalizedBox;
      label?: string;
    }>
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      kind: 'segment-points';
      source: GeneralImagePixels;
      sourceSha256: string;
      prompt: ScenePointPrompt;
      label?: string;
    }>
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      kind: 'count-glass-panes';
      source: GeneralImagePixels;
      sourceSha256: string;
    }>;

export type GeneralImageSceneSamWireMask = Omit<SceneRawSegmentMask, 'alpha'> & Readonly<{
  alpha8Base64: string;
}>;

export interface GeneralImageSceneSamWireGlassPanes {
  readonly paneCount: number;
  readonly detectedCount: number;
  readonly inferredCount: number;
  readonly bankAlpha8Base64: string;
  readonly paneBoxes: readonly ScenePixelBox[];
  readonly width: number;
  readonly height: number;
}

export type GeneralImageSceneSamResult =
  | Readonly<{ kind: 'masks'; masks: readonly GeneralImageSceneSamWireMask[]; unavailable?: true; confirmedEmpty?: true }>
  | Readonly<{ kind: 'glass-panes'; panes: GeneralImageSceneSamWireGlassPanes | null }>;

export function decodeSceneSamMasks(result: GeneralImageSceneSamResult | null): readonly SceneRawSegmentMask[] | null {
  if (!result || result.kind !== 'masks' || result.unavailable) return null;
  const masks: SceneRawSegmentMask[] = [];
  for (const { alpha8Base64, ...metadata } of result.masks) {
    const alpha = decodeGeneralImageBytes(alpha8Base64, metadata.width * metadata.height);
    if (alpha) masks.push(Object.freeze({ ...metadata, alpha }));
  }
  // Older workers also send bare empty replies when detection is unavailable.
  return masks.length > 0 || result.confirmedEmpty ? Object.freeze(masks) : null;
}

const SHA256_RE = /^[a-f0-9]{64}$/;

function isSafeInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function parseNormalizedBox(value: unknown): SceneNormalizedBox | null {
  const v = readExactDataRecord(value, { required: ['left', 'top', 'right', 'bottom'] });
  if (!v) return null;
  if (
    !isSafeInt(v.left, 0, SCENE_MODEL_GRID)
    || !isSafeInt(v.top, 0, SCENE_MODEL_GRID)
    || !isSafeInt(v.right, 0, SCENE_MODEL_GRID)
    || !isSafeInt(v.bottom, 0, SCENE_MODEL_GRID)
    || v.left >= v.right
    || v.top >= v.bottom
  ) {
    return null;
  }
  return Object.freeze({ left: v.left, top: v.top, right: v.right, bottom: v.bottom });
}

function parseNormalizedPoint(value: unknown): SceneNormalizedPoint | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [x, y] = value as unknown[];
  return isSafeInt(x, 0, SCENE_MODEL_GRID) && isSafeInt(y, 0, SCENE_MODEL_GRID) ? Object.freeze([x, y] as const) : null;
}

/**
 * Validates an interactive point prompt: whole-number clicks on the `0..SCENE_MODEL_GRID` grid, at most
 * `SCENE_POINT_PROMPT_MAX_POINTS` clicks in all, and at least one foreground click or a box.
 */
export function parseScenePointPrompt(value: unknown): ScenePointPrompt | null {
  const v = readExactDataRecord(value, { required: ['foreground', 'background'], optional: ['box'] });
  if (!v || !Array.isArray(v.foreground) || !Array.isArray(v.background)) return null;
  if (v.foreground.length + v.background.length > SCENE_POINT_PROMPT_MAX_POINTS) return null;
  const foreground = v.foreground.map(parseNormalizedPoint);
  const background = v.background.map(parseNormalizedPoint);
  if (foreground.some(point => point === null) || background.some(point => point === null)) return null;
  const box = v.box === undefined ? undefined : parseNormalizedBox(v.box);
  if (box === null) return null;
  if (foreground.length === 0 && !box) return null;
  return Object.freeze({
    foreground: Object.freeze(foreground as SceneNormalizedPoint[]),
    background: Object.freeze(background as SceneNormalizedPoint[]),
    ...(box ? { box } : {}),
  });
}

function parsePixelBox(value: unknown, maxW: number, maxH: number): ScenePixelBox | null {
  const v = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  if (!v) return null;
  if (!isSafeInt(v.x, 0, maxW) || !isSafeInt(v.y, 0, maxH) || !isSafeInt(v.width, 1, maxW) || !isSafeInt(v.height, 1, maxH)) {
    return null;
  }
  return Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height });
}

/**
 * A scene question that names a source the worker already holds instead of sending its pixels again: the same
 * question with `source` left out. Only a worker that answered a full request for that digest can resolve it; any other
 * worker answers 409 `scene-source-unknown` (or, before source references, 400) and the client sends the source once.
 */
export type GeneralImageSceneSamSourceRefRequest = GeneralImageSceneSamRequest extends infer R
  ? R extends GeneralImageSceneSamRequest ? Readonly<Omit<R, 'source'>> : never : never;

/** The refusal a worker gives a source reference it does not hold (never seen, evicted, or the worker restarted). */
export const SCENE_SAM_SOURCE_UNKNOWN = 'scene-source-unknown';

type SourceMode = 'inline' | 'ref';

function parseSceneSamRequest(value: unknown, mode: SourceMode): GeneralImageSceneSamRequest | GeneralImageSceneSamSourceRefRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { readonly kind?: unknown }).kind;
  const base = mode === 'inline' ? ['version', 'kind', 'source', 'sourceSha256'] : ['version', 'kind', 'sourceSha256'];
  const header = (v: Record<string, unknown> | null): { source?: GeneralImagePixels; sourceSha256: string } | null => {
    if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.sourceSha256 !== 'string' || !SHA256_RE.test(v.sourceSha256)) return null;
    if (mode === 'ref') return { sourceSha256: v.sourceSha256 };
    const source = parseGeneralImagePixels(v.source);
    return source ? { source, sourceSha256: v.sourceSha256 } : null;
  };
  if (kind === 'segment-text') {
    const v = readExactDataRecord(value, { required: [...base, 'text'] });
    const head = header(v);
    if (!v || !head || typeof v.text !== 'string' || v.text.trim().length === 0 || v.text.length > 160) return null;
    return Object.freeze({
      version: GENERAL_IMAGE_PROTOCOL,
      kind: 'segment-text' as const,
      ...head,
      text: v.text.trim(),
    }) as GeneralImageSceneSamRequest;
  }
  if (kind === 'segment-box') {
    const v = readExactDataRecord(value, { required: [...base, 'box'], optional: ['label'] });
    const head = header(v);
    const box = v && parseNormalizedBox(v.box);
    if (!v || !head || !box) return null;
    if (v.label !== undefined && (typeof v.label !== 'string' || v.label.length > 160)) return null;
    return Object.freeze({
      version: GENERAL_IMAGE_PROTOCOL,
      kind: 'segment-box' as const,
      ...head,
      box,
      ...(typeof v.label === 'string' ? { label: v.label } : {}),
    }) as GeneralImageSceneSamRequest;
  }
  if (kind === 'segment-points') {
    const v = readExactDataRecord(value, { required: [...base, 'prompt'], optional: ['label'] });
    const head = header(v);
    const prompt = v && parseScenePointPrompt(v.prompt);
    if (!v || !head || !prompt) return null;
    if (v.label !== undefined && (typeof v.label !== 'string' || v.label.length > 160)) return null;
    return Object.freeze({
      version: GENERAL_IMAGE_PROTOCOL,
      kind: 'segment-points' as const,
      ...head,
      prompt,
      ...(typeof v.label === 'string' ? { label: v.label } : {}),
    }) as GeneralImageSceneSamRequest;
  }
  if (kind === 'count-glass-panes') {
    const v = readExactDataRecord(value, { required: base });
    const head = header(v);
    if (!head) return null;
    return Object.freeze({
      version: GENERAL_IMAGE_PROTOCOL,
      kind: 'count-glass-panes' as const,
      ...head,
    }) as GeneralImageSceneSamRequest;
  }
  return null;
}

export function parseGeneralImageSceneSamRequest(value: unknown): GeneralImageSceneSamRequest | null {
  return parseSceneSamRequest(value, 'inline') as GeneralImageSceneSamRequest | null;
}

/** Parses a question sent by source reference (no `source` key); a request carrying pixels is not one. */
export function parseGeneralImageSceneSamSourceRefRequest(value: unknown): GeneralImageSceneSamSourceRefRequest | null {
  return parseSceneSamRequest(value, 'ref') as GeneralImageSceneSamSourceRefRequest | null;
}

/** The same question without its pixels, key order otherwise unchanged. */
export function sceneSamSourceRef(request: GeneralImageSceneSamRequest): GeneralImageSceneSamSourceRefRequest {
  const { source: _source, ...rest } = request;
  return Object.freeze(rest) as GeneralImageSceneSamSourceRefRequest;
}

/** A referenced question made whole again with the source the worker holds, in the order the full parser builds. */
export function withSceneSamSource(
  request: GeneralImageSceneSamSourceRefRequest, source: GeneralImagePixels,
): GeneralImageSceneSamRequest {
  const { version, kind, sourceSha256, ...question } = request as GeneralImageSceneSamSourceRefRequest & Record<string, unknown>;
  return Object.freeze({ version, kind, source, sourceSha256, ...question }) as GeneralImageSceneSamRequest;
}

const boxKey = (box: SceneNormalizedBox) => `${box.left},${box.top},${box.right},${box.bottom}`;

/** The prompt part of a remembered SAM answer's key for a point question (`SceneSamMemo` and the client cache share it). */
export function sceneSamPointPromptKey(prompt: ScenePointPrompt): string {
  const points = (list: readonly (readonly [number, number])[]) => list.map(([x, y]) => `${x},${y}`).join(';');
  return `fg=${points(prompt.foreground)}|bg=${points(prompt.background)}|box=${prompt.box ? boxKey(prompt.box) : ''}`;
}

/** The prompt part of a remembered SAM answer's key for a box question. */
export const sceneSamBoxKey = boxKey;

/** The key a remembered SAM answer is held under, on the worker (`SceneSamMemo`) and in the client's answer cache. */
export function sceneSamAnswerKey(sourceSha256: string, width: number, height: number, mode: string, prompt: string): string {
  // Built from parts: the memo's `<digest>:<w>x<h>|...` key is an identifier, not a dimension shown to anyone.
  return `${sourceSha256}:${[width, height].join('x')}|${mode}|${prompt}`;
}

/**
 * The answer-cache key for a parsed mask question, or null for a question no memo holds (the glass-pane count always
 * runs). Text is the trimmed text the parser kept, as the worker memo keys it.
 */
export function sceneSamRequestAnswerKey(request: GeneralImageSceneSamRequest): string | null {
  const { width, height } = request.source;
  if (request.kind === 'segment-text') return sceneSamAnswerKey(request.sourceSha256, width, height, 'text', request.text);
  if (request.kind === 'segment-box') return sceneSamAnswerKey(request.sourceSha256, width, height, 'box', boxKey(request.box));
  if (request.kind === 'segment-points') {
    return sceneSamAnswerKey(request.sourceSha256, width, height, 'points', sceneSamPointPromptKey(request.prompt));
  }
  return null;
}

/**
 * Completed mask answers the client already holds, keyed as the worker memo keys them, so a repeated question is not
 * sent at all. Only answers the worker memo would also have kept are held (a completed search, an empty one included);
 * an unavailable answer and the glass-pane count are never held. Bounded by base64 characters held, least recently
 * used first; answers are frozen, so every caller gets the same immutable reply.
 */
export class SceneSamAnswerCache {
  private readonly entries = new Map<string, { result: GeneralImageSceneSamResult; chars: number }>();
  private chars = 0;
  hits = 0;

  constructor(readonly maxEntries = 512, readonly maxChars = 48 * 1024 * 1024) {}

  get size(): number { return this.entries.size; }
  get retainedChars(): number { return this.chars; }

  get(key: string): GeneralImageSceneSamResult | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.hits += 1;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.result;
  }

  set(key: string, result: GeneralImageSceneSamResult): void {
    if (result.kind !== 'masks' || result.unavailable || this.maxEntries < 1) return;
    const chars = result.masks.reduce((sum, mask) => sum + mask.alpha8Base64.length, 0);
    if (chars > this.maxChars) return;
    const existing = this.entries.get(key);
    if (existing) { this.entries.delete(key); this.chars -= existing.chars; }
    this.entries.set(key, { result, chars });
    this.chars += chars;
    for (const [oldest, entry] of this.entries) {
      if (this.entries.size <= this.maxEntries && this.chars <= this.maxChars) break;
      this.entries.delete(oldest);
      this.chars -= entry.chars;
    }
  }
}

export function parseGeneralImageSceneSamResult(value: unknown): GeneralImageSceneSamResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { readonly kind?: unknown }).kind;
  if (kind === 'masks') {
    const v = readExactDataRecord(value, { required: ['kind', 'masks'], optional: ['unavailable', 'confirmedEmpty'] });
    if (!v || !Array.isArray(v.masks) || v.masks.length > 32) return null;
    if (v.unavailable !== undefined && (v.unavailable !== true || v.masks.length > 0)) return null;
    if (v.confirmedEmpty !== undefined && (v.confirmedEmpty !== true || v.masks.length > 0 || v.unavailable)) return null;
    const masks: GeneralImageSceneSamWireMask[] = [];
    for (const raw of v.masks) {
      const m = readExactDataRecord(raw, { required: ['alpha8Base64', 'width', 'height', 'score', 'scoreKind'], optional: ['label', 'regionId', 'unreliable', 'cleanupGuarded', 'alreadyGrown', 'detectedCount', 'inferredCount'] });
      if (!m || !isSafeInt(m.width, 1, 8192) || !isSafeInt(m.height, 1, 8192)) return null;
      if (typeof m.alpha8Base64 !== 'string' || !decodeGeneralImageBytes(m.alpha8Base64, m.width * m.height)) return null;
      if (typeof m.score !== 'number' || !Number.isFinite(m.score) || m.score < 0 || m.score > 1) return null;
      if (m.scoreKind !== 'predicted-iou' && m.scoreKind !== 'detector-confidence') return null;
      if (m.label !== undefined && (typeof m.label !== 'string' || m.label.length > 160)) return null;
      if (m.regionId !== undefined && (typeof m.regionId !== 'string' || m.regionId.length > 160)) return null;
      if ([m.unreliable, m.cleanupGuarded, m.alreadyGrown].some(flag => flag !== undefined && flag !== true)) return null;
      if (m.detectedCount !== undefined && !isSafeInt(m.detectedCount, 0, 256)) return null;
      if (m.inferredCount !== undefined && !isSafeInt(m.inferredCount, 0, 256)) return null;
      masks.push(Object.freeze({
        alpha8Base64: m.alpha8Base64,
        width: m.width,
        height: m.height,
        score: m.score,
        scoreKind: m.scoreKind,
        ...(typeof m.label === 'string' ? { label: m.label } : {}),
        ...(typeof m.regionId === 'string' ? { regionId: m.regionId } : {}),
        ...(m.unreliable === true ? { unreliable: true as const } : {}),
        ...(m.cleanupGuarded === true ? { cleanupGuarded: true as const } : {}),
        ...(m.alreadyGrown === true ? { alreadyGrown: true as const } : {}),
        ...(typeof m.detectedCount === 'number' ? { detectedCount: m.detectedCount } : {}),
        ...(typeof m.inferredCount === 'number' ? { inferredCount: m.inferredCount } : {}),
      }));
    }
    return Object.freeze({
      kind: 'masks' as const,
      masks: Object.freeze(masks),
      ...(v.unavailable === true ? { unavailable: true as const } : {}),
      ...(v.confirmedEmpty === true ? { confirmedEmpty: true as const } : {}),
    });
  }
  if (kind === 'glass-panes') {
    const v = readExactDataRecord(value, { required: ['kind', 'panes'] });
    if (!v) return null;
    if (v.panes === null) return Object.freeze({ kind: 'glass-panes' as const, panes: null });
    const p = readExactDataRecord(v.panes, {
      required: ['paneCount', 'detectedCount', 'inferredCount', 'bankAlpha8Base64', 'paneBoxes', 'width', 'height'],
    });
    if (!p || !isSafeInt(p.width, 1, 8192) || !isSafeInt(p.height, 1, 8192)) return null;
    if (!isSafeInt(p.paneCount, 1, 256) || !isSafeInt(p.detectedCount, 0, 256) || !isSafeInt(p.inferredCount, 0, 256)) return null;
    if (typeof p.bankAlpha8Base64 !== 'string' || !decodeGeneralImageBytes(p.bankAlpha8Base64, p.width * p.height)) return null;
    if (!Array.isArray(p.paneBoxes) || p.paneBoxes.length > 256) return null;
    const paneBoxes: ScenePixelBox[] = [];
    for (const rawBox of p.paneBoxes) {
      const box = parsePixelBox(rawBox, p.width, p.height);
      if (!box) return null;
      paneBoxes.push(box);
    }
    return Object.freeze({
      kind: 'glass-panes' as const,
      panes: Object.freeze({
        paneCount: p.paneCount,
        detectedCount: p.detectedCount,
        inferredCount: p.inferredCount,
        bankAlpha8Base64: p.bankAlpha8Base64,
        paneBoxes: Object.freeze(paneBoxes),
        width: p.width,
        height: p.height,
      }),
    });
  }
  return null;
}
