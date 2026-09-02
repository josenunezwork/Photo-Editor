import { normalizeHexColor } from '@/lib/color/color';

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

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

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
  context: ColorSamplerDocumentContext,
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

function normalizeReadout(readout: ColorSamplerReadout): ColorSamplerReadout | null {
  const hex = normalizeHexColor(readout.hex);
  const x = finiteInteger(readout.x);
  const y = finiteInteger(readout.y);

  if (
    !hex
    || x === null
    || y === null
    || (readout.target !== 'foreground' && readout.target !== 'background')
    || (readout.source !== 'merged' && readout.source !== 'layer')
    || (readout.sampleSize !== 1 && readout.sampleSize !== 3 && readout.sampleSize !== 5)
  ) {
    return null;
  }

  return { ...readout, hex, x, y };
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

function normalizeStoredRecord(value: unknown, fallbackIndex: number): PinnedColorSampler | null {
  const candidate = objectRecord(value);

  if (!candidate) {
    return null;
  }

  const readout = normalizeReadout({
    hex: typeof candidate.hex === 'string' ? candidate.hex : '',
    target: candidate.target as ColorSamplerTarget,
    source: candidate.source as ColorSamplerSource,
    sampleSize: candidate.sampleSize as ColorSamplerSize,
    x: candidate.x as number,
    y: candidate.y as number,
  });
  const id = boundedString(candidate.id, 160);
  const capturedAt = normalizedTimestamp(candidate.capturedAt);
  const updatedAt = normalizedTimestamp(candidate.updatedAt);

  if (!readout || !id || capturedAt === null || updatedAt === null) {
    return null;
  }

  const context = normalizeContext({
    documentId: candidate.documentId as string | null,
    documentName: candidate.documentName as string | null,
    documentRevision: candidate.documentRevision as number | null,
    layerId: candidate.layerId as string | null,
    layerName: candidate.layerName as string | null,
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
    const envelope = objectRecord(parsed);
    const candidates = Array.isArray(parsed)
      ? parsed
      : envelope?.version === 1 && Array.isArray(envelope.records)
        ? envelope.records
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
