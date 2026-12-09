import { normalizeHexColor } from '@/lib/color/color';
import { isRecord } from '@/lib/guards';

export const PINNED_COLOR_SAMPLERS_STORAGE_KEY = 'gimpshop:pinnedColorSamplers';
export const MAX_PINNED_COLOR_SAMPLERS = 24;

export type ColorSamplerTarget = 'foreground' | 'background';
export type ColorSamplerSource = 'merged' | 'layer';
export type ColorSamplerSize = 1 | 3 | 5;

export interface ColorSamplerReadout {
  hex: string;
  target: ColorSamplerTarget;
  source: ColorSamplerSource;
  sampleSize: ColorSamplerSize;
  x: number;
  y: number;
}

export interface ColorSamplerDocumentContext {
  documentId: string | null;
  documentName: string | null;
  documentRevision: number | null;
  layerId: string | null;
  layerName: string | null;
}

/**
 * A deliberately static picker snapshot. It records the exact readout and
 * document revision seen when pinned or refreshed; it does not live-sample the
 * canvas as the document changes.
 */
export interface PinnedColorSampler extends ColorSamplerReadout, ColorSamplerDocumentContext {
  id: string;
  name: string;
  capturedAt: number;
  updatedAt: number;
}

interface StoredColorSamplers {
  version: 1;
  records: PinnedColorSampler[];
}

interface CreatePinnedColorSamplerOptions {
  id?: string;
  name?: string;
  now?: number;
}

/** The same fields before validation: stored JSON may hold anything under each key. */
type Unvalidated<T> = { [K in keyof T]: unknown };

function finiteInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

function boundedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().slice(0, maxLength);
  return normalized.length > 0 ? normalized : null;
}

function nullableString(value: unknown, maxLength: number): string | null {
  return value === null ? null : boundedString(value, maxLength);
}

function normalizedTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

function normalizeContext(
  context: Unvalidated<ColorSamplerDocumentContext>,
  source: ColorSamplerSource,
): ColorSamplerDocumentContext {
  const documentRevision = finiteInteger(context.documentRevision);

  return {
    documentId: nullableString(context.documentId, 160),
    documentName: nullableString(context.documentName, 240),
    documentRevision: documentRevision !== null && documentRevision >= 0 ? documentRevision : null,
    layerId: source === 'layer' ? nullableString(context.layerId, 160) : null,
    layerName: source === 'layer' ? nullableString(context.layerName, 240) : null,
  };
}

function normalizeReadout(readout: Unvalidated<ColorSamplerReadout>): ColorSamplerReadout | null {
  const hex = typeof readout.hex === 'string' ? normalizeHexColor(readout.hex) : null;
  const x = finiteInteger(readout.x);
  const y = finiteInteger(readout.y);
  const { target, source, sampleSize } = readout;

  if (
    !hex
    || x === null
    || y === null
    || (target !== 'foreground' && target !== 'background')
    || (source !== 'merged' && source !== 'layer')
    || (sampleSize !== 1 && sampleSize !== 3 && sampleSize !== 5)
  ) {
    return null;
  }

  return { ...readout, hex, target, source, sampleSize, x, y };
}

function createSamplerId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `sampler-${crypto.randomUUID()}`;
  }

  return `sampler-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function storageOrNull(storage?: Storage | null): Storage | null {
  if (storage !== undefined) {
    return storage;
  }

  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function normalizeStoredRecord(candidate: unknown, fallbackIndex: number): PinnedColorSampler | null {
  if (!isRecord(candidate)) {
    return null;
  }

  const readout = normalizeReadout({
    hex: candidate.hex,
    target: candidate.target,
    source: candidate.source,
    sampleSize: candidate.sampleSize,
    x: candidate.x,
    y: candidate.y,
  });
  const id = boundedString(candidate.id, 160);
  const capturedAt = normalizedTimestamp(candidate.capturedAt);
  const updatedAt = normalizedTimestamp(candidate.updatedAt);

  if (!readout || !id || capturedAt === null || updatedAt === null) {
    return null;
  }

  const context = normalizeContext({
    documentId: candidate.documentId,
    documentName: candidate.documentName,
    documentRevision: candidate.documentRevision,
    layerId: candidate.layerId,
    layerName: candidate.layerName,
  }, readout.source);

  return {
    ...readout,
    ...context,
    id,
    name: boundedString(candidate.name, 80) ?? `Pinned readout ${fallbackIndex + 1}`,
    capturedAt,
    updatedAt: Math.max(capturedAt, updatedAt),
  };
}

export function createPinnedColorSampler(
  readout: ColorSamplerReadout,
  context: ColorSamplerDocumentContext,
  options: CreatePinnedColorSamplerOptions = {},
): PinnedColorSampler | null {
  const normalized = normalizeReadout(readout);

  if (!normalized) {
    return null;
  }

  const now = normalizedTimestamp(options.now ?? Date.now()) ?? Date.now();

  return {
    ...normalized,
    ...normalizeContext(context, normalized.source),
    id: boundedString(options.id, 160) ?? createSamplerId(),
    name: boundedString(options.name, 80) ?? 'Pinned readout',
    capturedAt: now,
    updatedAt: now,
  };
}

export function appendPinnedColorSampler(
  records: readonly PinnedColorSampler[],
  record: PinnedColorSampler,
): PinnedColorSampler[] {
  return [record, ...records.filter((candidate) => candidate.id !== record.id)]
    .slice(0, MAX_PINNED_COLOR_SAMPLERS);
}

export function renamePinnedColorSampler(
  records: readonly PinnedColorSampler[],
  id: string,
  name: string,
): PinnedColorSampler[] {
  const normalizedName = boundedString(name, 80);

  if (!normalizedName) {
    return [...records];
  }

  return records.map((record) => record.id === id && record.name !== normalizedName
    ? { ...record, name: normalizedName }
    : record);
}

export function refreshPinnedColorSampler(
  records: readonly PinnedColorSampler[],
  id: string,
  readout: ColorSamplerReadout,
  context: ColorSamplerDocumentContext,
  now = Date.now(),
): PinnedColorSampler[] {
  const normalized = normalizeReadout(readout);
  const updatedAt = normalizedTimestamp(now);

  if (!normalized || updatedAt === null) {
    return [...records];
  }

  const normalizedContext = normalizeContext(context, normalized.source);

  return records.map((record) => record.id === id
    ? {
        ...record,
        ...normalized,
        ...normalizedContext,
        updatedAt: Math.max(record.capturedAt, updatedAt),
      }
    : record);
}

export function removePinnedColorSampler(
  records: readonly PinnedColorSampler[],
  id: string,
): PinnedColorSampler[] {
  return records.filter((record) => record.id !== id);
}

export function loadPinnedColorSamplers(storage?: Storage | null): PinnedColorSampler[] {
  const target = storageOrNull(storage);

  if (!target) {
    return [];
  }

  try {
    const raw = target.getItem(PINNED_COLOR_SAMPLERS_STORAGE_KEY);

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);
    const candidates = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && parsed.version === 1 && Array.isArray(parsed.records)
        ? parsed.records
        : [];
    const ids = new Set<string>();
    const records: PinnedColorSampler[] = [];

    for (const candidate of candidates) {
      const record = normalizeStoredRecord(candidate, records.length);

      if (!record || ids.has(record.id)) {
        continue;
      }

      ids.add(record.id);
      records.push(record);

      if (records.length === MAX_PINNED_COLOR_SAMPLERS) {
        break;
      }
    }

    return records;
  } catch {
    return [];
  }
}

export function persistPinnedColorSamplers(
  records: readonly PinnedColorSampler[],
  storage?: Storage | null,
): boolean {
  const target = storageOrNull(storage);

  if (!target) {
    return false;
  }

  try {
    const safeRecords = records
      .map((record, index) => normalizeStoredRecord(record, index))
      .filter((record): record is PinnedColorSampler => record !== null)
      .slice(0, MAX_PINNED_COLOR_SAMPLERS);
    const payload: StoredColorSamplers = { version: 1, records: safeRecords };
    target.setItem(PINNED_COLOR_SAMPLERS_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}
