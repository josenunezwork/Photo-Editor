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

export function parseGeneralImageSceneSamRequest(value: unknown): GeneralImageSceneSamRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { readonly kind?: unknown }).kind;
  if (kind === 'segment-text') {
    const v = readExactDataRecord(value, { required: ['version', 'kind', 'source', 'sourceSha256', 'text'] });
    if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.sourceSha256 !== 'string' || !SHA256_RE.test(v.sourceSha256)) return null;
    const source = parseGeneralImagePixels(v.source);
    if (!source || typeof v.text !== 'string' || v.text.trim().length === 0 || v.text.length > 160) return null;
    return Object.freeze({
      version: GENERAL_IMAGE_PROTOCOL,
      kind: 'segment-text' as const,
      source,
      sourceSha256: v.sourceSha256,
      text: v.text.trim(),
    });
  }
  if (kind === 'segment-box') {
    const v = readExactDataRecord(value, { required: ['version', 'kind', 'source', 'sourceSha256', 'box'], optional: ['label'] });
    if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.sourceSha256 !== 'string' || !SHA256_RE.test(v.sourceSha256)) return null;
    const source = parseGeneralImagePixels(v.source);
    const box = parseNormalizedBox(v.box);
    if (!source || !box) return null;
    if (v.label !== undefined && (typeof v.label !== 'string' || v.label.length > 160)) return null;
    return Object.freeze({
      version: GENERAL_IMAGE_PROTOCOL,
      kind: 'segment-box' as const,
      source,
      sourceSha256: v.sourceSha256,
      box,
      ...(typeof v.label === 'string' ? { label: v.label } : {}),
    });
  }
  if (kind === 'segment-points') {
    const v = readExactDataRecord(value, { required: ['version', 'kind', 'source', 'sourceSha256', 'prompt'], optional: ['label'] });
    if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.sourceSha256 !== 'string' || !SHA256_RE.test(v.sourceSha256)) return null;
    const source = parseGeneralImagePixels(v.source);
    const prompt = parseScenePointPrompt(v.prompt);
    if (!source || !prompt) return null;
    if (v.label !== undefined && (typeof v.label !== 'string' || v.label.length > 160)) return null;
    return Object.freeze({
      version: GENERAL_IMAGE_PROTOCOL,
      kind: 'segment-points' as const,
      source,
      sourceSha256: v.sourceSha256,
      prompt,
      ...(typeof v.label === 'string' ? { label: v.label } : {}),
    });
  }
  if (kind === 'count-glass-panes') {
    const v = readExactDataRecord(value, { required: ['version', 'kind', 'source', 'sourceSha256'] });
    if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.sourceSha256 !== 'string' || !SHA256_RE.test(v.sourceSha256)) return null;
    const source = parseGeneralImagePixels(v.source);
    if (!source) return null;
    return Object.freeze({
      version: GENERAL_IMAGE_PROTOCOL,
      kind: 'count-glass-panes' as const,
      source,
      sourceSha256: v.sourceSha256,
    });
  }
  return null;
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
