import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImageBytes } from './pixels';
import { parseGeneralImagePixels } from './protocol';
import type { PixelRect, Rgb } from './layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels } from './types';

/** Response header advertising the worker-backed LayerProgram pixel Sources runnable in this session. */
export const GENERAL_IMAGE_LAYER_SOURCES_HEADER = 'X-Gimpshop-Layer-Sources' as const;

// Stable refusal diagnostic carried by the existing layer-source response.
export const GENERAL_IMAGE_DONOR_PHASE_REFUSAL = 'The repeat could not be verified on both sides of the mark.';
export const GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY_HEADER = 'X-Gimpshop-Layer-Source-Concurrency' as const;
export const GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY = 3;

/** The client's connection to the worker dropped during one layer-source request (after its one retry); never an abort. */
export class GeneralImageLayerSourceTransportError extends Error {}

export const GENERAL_IMAGE_WORKER_LAYER_SOURCES = /*#__PURE__*/ Object.freeze([
  'recolor-surface',
  'remove-mark',
  'donor',
  'lama',
  'ground-composite',
] as const);

export type GeneralImageWorkerLayerSourceKind = typeof GENERAL_IMAGE_WORKER_LAYER_SOURCES[number];

export function isGeneralImageWorkerLayerSourceKind(value: unknown): value is GeneralImageWorkerLayerSourceKind {
  return typeof value === 'string' && (GENERAL_IMAGE_WORKER_LAYER_SOURCES as readonly string[]).includes(value);
}

/** Parses the comma-separated `X-Gimpshop-Layer-Sources` status header in canonical order; null if malformed. */
export function parseGeneralImageWorkerLayerSourcesHeader(
  raw: string | null | undefined,
): readonly GeneralImageWorkerLayerSourceKind[] | null {
  if (raw === null || raw === undefined) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parts = trimmed.split(',').map(part => part.trim());
  if (parts.some(part => !isGeneralImageWorkerLayerSourceKind(part))) return null;
  const set = new Set<GeneralImageWorkerLayerSourceKind>(parts as GeneralImageWorkerLayerSourceKind[]);
  if (set.size !== parts.length) return null;
  return Object.freeze(GENERAL_IMAGE_WORKER_LAYER_SOURCES.filter(kind => set.has(kind)));
}

export type GeneralImageLayerSourceRequest =
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      taskId: string;
      kind: 'recolor-surface';
      crop: GeneralImagePixels;
      alpha8Base64: string;
      protect8Base64?: string | null;
      targetRgb: Rgb;
      strength: number;
      featherPx: number;
      protectHardware: boolean;
      unmixEdges: boolean;
    }>
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      taskId: string;
      kind: 'remove-mark';
      crop: GeneralImagePixels;
      alpha8Base64: string;
      inpaintQualified: boolean;
      ventGuard: boolean;
      /** The same competition already runs a separate `inpaint:lama` candidate, so the embedded LaMa would duplicate it. */
      lamaCompetes?: boolean;
    }>
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      taskId: string;
      kind: 'donor';
      fullPhoto: GeneralImagePixels;
      roi: PixelRect;
      alpha8Base64: string;
      donorExclusion8Base64?: string;
      requireVerified?: boolean;
    }>
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      taskId: string;
      kind: 'lama';
      crop: GeneralImagePixels;
      alpha8Base64: string;
    }>
  | Readonly<{
      version: typeof GENERAL_IMAGE_PROTOCOL;
      taskId: string;
      kind: 'ground-composite';
      crop: GeneralImagePixels;
      subjectAlpha8Base64: string;
      floorAlpha8Base64: string;
      harmonize: number;
      contact: number;
    }>;

export type GeneralImageLayerSourceResult =
  | Readonly<{
      kind: 'pixels';
      pixels: GeneralImagePixels;
      summary: string;
      measurements: Readonly<Record<string, number>>;
      /** One byte per pixel of `pixels`: 255 where a removal solved beyond the requested matte (thin rim, cast shadow). */
      grownCoverage8Base64?: string;
    }>
  | Readonly<{
      kind: 'refused';
      sourceKind: string;
      reason: string;
    }>;

const SAFE_TASK_ID = /^[a-zA-Z0-9_-]{1,80}$/;

function isFiniteNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isSafeInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function parseRgb(value: unknown): Rgb | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  if (!value.every(channel => isSafeInt(channel, 0, 255))) return null;
  return Object.freeze([value[0] as number, value[1] as number, value[2] as number] as const);
}

function parseAlphaBase64(value: unknown, expectedPixels: number): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  return decodeGeneralImageBytes(value, expectedPixels) ? value : null;
}

function parsePixelRect(value: unknown, maxW: number, maxH: number): PixelRect | null {
  const v = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  if (!v) return null;
  if (!isSafeInt(v.x, 0, maxW - 1) || !isSafeInt(v.y, 0, maxH - 1)) return null;
  if (!isSafeInt(v.width, 1, maxW) || !isSafeInt(v.height, 1, maxH)) return null;
  if (v.x + v.width > maxW || v.y + v.height > maxH) return null;
  return Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height });
}

export function parseGeneralImageLayerSourceRequest(value: unknown): GeneralImageLayerSourceRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { readonly kind?: unknown }).kind;
  switch (kind) {
    case 'recolor-surface': {
      const v = readExactDataRecord(value, {
        required: ['version', 'taskId', 'kind', 'crop', 'alpha8Base64', 'targetRgb', 'strength', 'featherPx', 'protectHardware', 'unmixEdges'],
        optional: ['protect8Base64'],
      });
      if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.taskId !== 'string' || !SAFE_TASK_ID.test(v.taskId)) return null;
      const crop = parseGeneralImagePixels(v.crop);
      if (!crop) return null;
      const expected = crop.width * crop.height;
      const alpha8Base64 = parseAlphaBase64(v.alpha8Base64, expected);
      const targetRgb = parseRgb(v.targetRgb);
      if (!alpha8Base64 || !targetRgb) return null;
      const protect8Base64 = v.protect8Base64 === undefined || v.protect8Base64 === null
        ? null
        : parseAlphaBase64(v.protect8Base64, expected);
      if (v.protect8Base64 !== undefined && v.protect8Base64 !== null && !protect8Base64) return null;
      if (!isFiniteNumber(v.strength, 0.05, 1) || !isFiniteNumber(v.featherPx, 0, 12)) return null;
      if (typeof v.protectHardware !== 'boolean' || typeof v.unmixEdges !== 'boolean') return null;
      return Object.freeze({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: v.taskId,
        kind: 'recolor-surface' as const,
        crop,
        alpha8Base64,
        ...(protect8Base64 ? { protect8Base64 } : {}),
        targetRgb,
        strength: v.strength,
        featherPx: v.featherPx,
        protectHardware: v.protectHardware,
        unmixEdges: v.unmixEdges,
      });
    }
    case 'remove-mark': {
      const v = readExactDataRecord(value, {
        required: ['version', 'taskId', 'kind', 'crop', 'alpha8Base64', 'inpaintQualified', 'ventGuard'],
        optional: ['lamaCompetes'],
      });
      if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.taskId !== 'string' || !SAFE_TASK_ID.test(v.taskId)) return null;
      const crop = parseGeneralImagePixels(v.crop);
      if (!crop) return null;
      const alpha8Base64 = parseAlphaBase64(v.alpha8Base64, crop.width * crop.height);
      if (!alpha8Base64 || typeof v.inpaintQualified !== 'boolean' || typeof v.ventGuard !== 'boolean') return null;
      if (v.lamaCompetes !== undefined && typeof v.lamaCompetes !== 'boolean') return null;
      return Object.freeze({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: v.taskId,
        kind: 'remove-mark' as const,
        crop,
        alpha8Base64,
        inpaintQualified: v.inpaintQualified,
        ventGuard: v.ventGuard,
        ...(v.lamaCompetes !== undefined ? { lamaCompetes: v.lamaCompetes } : {}),
      });
    }
    case 'donor': {
      const v = readExactDataRecord(value, {
        required: ['version', 'taskId', 'kind', 'fullPhoto', 'roi', 'alpha8Base64'],
        optional: ['requireVerified', 'donorExclusion8Base64'],
      });
      if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.taskId !== 'string' || !SAFE_TASK_ID.test(v.taskId)) return null;
      const fullPhoto = parseGeneralImagePixels(v.fullPhoto);
      if (!fullPhoto) return null;
      const roi = parsePixelRect(v.roi, fullPhoto.width, fullPhoto.height);
      if (!roi) return null;
      const alpha8Base64 = parseAlphaBase64(v.alpha8Base64, roi.width * roi.height);
      if (!alpha8Base64) return null;
      const donorExclusion8Base64 = v.donorExclusion8Base64 === undefined
        ? undefined : parseAlphaBase64(v.donorExclusion8Base64, fullPhoto.width * fullPhoto.height);
      if (donorExclusion8Base64 === null) return null;
      if (v.requireVerified !== undefined && typeof v.requireVerified !== 'boolean') return null;
      return Object.freeze({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: v.taskId,
        kind: 'donor' as const,
        fullPhoto,
        roi,
        alpha8Base64,
        ...(donorExclusion8Base64 !== undefined ? { donorExclusion8Base64 } : {}),
        ...(v.requireVerified !== undefined ? { requireVerified: v.requireVerified } : {}),
      });
    }
    case 'lama': {
      const v = readExactDataRecord(value, {
        required: ['version', 'taskId', 'kind', 'crop', 'alpha8Base64'],
      });
      if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.taskId !== 'string' || !SAFE_TASK_ID.test(v.taskId)) return null;
      const crop = parseGeneralImagePixels(v.crop);
      if (!crop) return null;
      const alpha8Base64 = parseAlphaBase64(v.alpha8Base64, crop.width * crop.height);
      if (!alpha8Base64) return null;
      return Object.freeze({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: v.taskId,
        kind: 'lama' as const,
        crop,
        alpha8Base64,
      });
    }
    case 'ground-composite': {
      const v = readExactDataRecord(value, {
        required: ['version', 'taskId', 'kind', 'crop', 'subjectAlpha8Base64', 'floorAlpha8Base64', 'harmonize', 'contact'],
      });
      if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || typeof v.taskId !== 'string' || !SAFE_TASK_ID.test(v.taskId)) return null;
      const crop = parseGeneralImagePixels(v.crop);
      if (!crop) return null;
      const expected = crop.width * crop.height;
      const subjectAlpha8Base64 = parseAlphaBase64(v.subjectAlpha8Base64, expected);
      const floorAlpha8Base64 = parseAlphaBase64(v.floorAlpha8Base64, expected);
      if (!subjectAlpha8Base64 || !floorAlpha8Base64) return null;
      if (!isFiniteNumber(v.harmonize, 0, 1) || !isFiniteNumber(v.contact, 0, 1)) return null;
      return Object.freeze({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: v.taskId,
        kind: 'ground-composite' as const,
        crop,
        subjectAlpha8Base64,
        floorAlpha8Base64,
        harmonize: v.harmonize,
        contact: v.contact,
      });
    }
    default:
      return null;
  }
}

export function parseGeneralImageLayerSourceResult(value: unknown): GeneralImageLayerSourceResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { readonly kind?: unknown }).kind;
  if (kind === 'pixels') {
    const v = readExactDataRecord(value, { required: ['kind', 'pixels', 'summary', 'measurements'], optional: ['grownCoverage8Base64'] });
    if (!v || typeof v.summary !== 'string' || v.summary.length === 0 || v.summary.length > 500) return null;
    const pixels = parseGeneralImagePixels(v.pixels);
    if (!pixels) return null;
    const grownCoverage8Base64 = v.grownCoverage8Base64 === undefined
      ? undefined : parseAlphaBase64(v.grownCoverage8Base64, pixels.width * pixels.height);
    if (grownCoverage8Base64 === null) return null;
    if (!v.measurements || typeof v.measurements !== 'object' || Array.isArray(v.measurements)) return null;
    const measurements: Record<string, number> = {};
    const entries = Object.entries(v.measurements as Record<string, unknown>);
    if (entries.length > 32) return null;
    for (const [key, num] of entries) {
      if (key.length === 0 || key.length > 64 || typeof num !== 'number' || !Number.isFinite(num)) return null;
      measurements[key] = num;
    }
    return Object.freeze({
      kind: 'pixels' as const,
      pixels,
      summary: v.summary,
      measurements: Object.freeze(measurements),
      ...(grownCoverage8Base64 ? { grownCoverage8Base64 } : {}),
    });
  }
  if (kind === 'refused') {
    const v = readExactDataRecord(value, { required: ['kind', 'sourceKind', 'reason'] });
    if (!v || typeof v.sourceKind !== 'string' || v.sourceKind.length === 0 || v.sourceKind.length > 64) return null;
    if (typeof v.reason !== 'string' || v.reason.length === 0 || v.reason.length > 500) return null;
    return Object.freeze({
      kind: 'refused' as const,
      sourceKind: v.sourceKind,
      reason: v.reason,
    });
  }
  return null;
}
