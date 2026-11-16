import { retainedBufferBytes } from '@/lib/retainedBufferBytes';

export const MAX_EMBEDDED_ICC_PROFILE_BYTES = 16 * 1024 * 1024;

export type ImageContainer = 'jpeg' | 'png' | 'webp' | 'unknown';
export type ColorProfileSource = 'declared-srgb' | 'embedded' | 'unmanaged';

export interface ColorProfileSummary {
  byteLength: number;
  colorSpace: string | null;
  fingerprint: string | null;
  name: string;
  pcs: string | null;
  source: ColorProfileSource;
  version: string | null;
}

export interface ExtractedColorProfile {
  container: ImageContainer;
  data: Uint8Array | null;
  summary: ColorProfileSummary;
}

export type WorkingColorSpace = 'linear-srgb';
export type WorkingPrecision = 'float16';
export type RenderingIntent = 'relative-colorimetric';

export interface DocumentColorSettings {
  blackPointCompensation: true;
  displaySpace: 'srgb';
  importConversion: 'assumed-srgb' | 'browser-managed-srgb';
  renderingIntent: RenderingIntent;
  sourceProfile: ColorProfileSummary;
  workingPrecision: WorkingPrecision;
  workingSpace: WorkingColorSpace;
}

export const SRGB_PROFILE: ColorProfileSummary = {
  byteLength: 0,
  colorSpace: 'RGB',
  fingerprint: null,
  name: 'sRGB IEC61966-2.1',
  pcs: 'XYZ',
  source: 'declared-srgb',
  version: null,
};

export const UNMANAGED_PROFILE: ColorProfileSummary = {
  byteLength: 0,
  colorSpace: null,
  fingerprint: null,
  name: 'Unmanaged RGB (treated as sRGB)',
  pcs: null,
  source: 'unmanaged',
  version: null,
};

/**
 * Bytes an embedded ICC profile actually keeps alive, or 0 when there is none.
 *
 * `Document.embeddedColorProfile` is a `Uint8Array`, and a `Uint8Array` pins its
 * whole `ArrayBuffer`: the *view's* `byteLength` is not what the heap gives back
 * when the document closes. The PNG path proves the gap is not theoretical —
 * `colorProfile.extractPngProfile` inflates into a caller-supplied
 * `MAX_EMBEDDED_ICC_PROFILE_BYTES + 1` sentinel buffer and returns a short view
 * over it, so an uncopied 3 KB profile would retain 16 MiB. `createDocument`
 * copies with `.slice()` and `extractPngProfile` now copies too, which is what
 * makes the document's charge exact; this function stays honest for any view
 * that was not copied.
 *
 * A resizable buffer is charged at its maximum capacity through
 * `retainedBufferBytes` in `@/lib/retainedBufferBytes`: a buffer that can grow
 * after admission has to be billed at what it may become, not at what it is.
 */
export function embeddedColorProfileRetainedBytes(profile: Uint8Array | null | undefined): number {
  if (!profile) {
    return 0;
  }

  return retainedBufferBytes(profile.buffer);
}

export function createDocumentColorSettings(sourceProfile: ColorProfileSummary = SRGB_PROFILE): DocumentColorSettings {
  return {
    blackPointCompensation: true,
    displaySpace: 'srgb',
    importConversion: sourceProfile.source === 'embedded' ? 'browser-managed-srgb' : 'assumed-srgb',
    renderingIntent: 'relative-colorimetric',
    sourceProfile: { ...sourceProfile },
    workingPrecision: 'float16',
    workingSpace: 'linear-srgb',
  };
}

export function colorSettingsSummary(settings: DocumentColorSettings): string {
  const source = settings.sourceProfile.source === 'embedded'
    ? settings.sourceProfile.name + ' embedded'
    : settings.sourceProfile.name;
  return `Linear sRGB · 16-bit float · ${source}`;
}

export function normalizeDocumentColorSettings(value: unknown): DocumentColorSettings {
  if (!value || typeof value !== 'object') {
    return createDocumentColorSettings();
  }

  const record = value as Record<string, unknown>;
  const sourceRecord = record.sourceProfile && typeof record.sourceProfile === 'object'
    ? record.sourceProfile as Record<string, unknown>
    : {};
  const source: ColorProfileSource = sourceRecord.source === 'embedded'
    || sourceRecord.source === 'declared-srgb'
    || sourceRecord.source === 'unmanaged'
    ? sourceRecord.source
    : 'declared-srgb';
  const sourceProfile: ColorProfileSummary = {
    byteLength: finiteNonNegativeInteger(sourceRecord.byteLength),
    colorSpace: nullableShortString(sourceRecord.colorSpace),
    fingerprint: nullableShortString(sourceRecord.fingerprint),
    name: shortString(sourceRecord.name, source === 'embedded' ? 'Embedded ICC profile' : SRGB_PROFILE.name),
    pcs: nullableShortString(sourceRecord.pcs),
    source,
    version: nullableShortString(sourceRecord.version),
  };
  const normalized = createDocumentColorSettings(sourceProfile);

  return {
    ...normalized,
    importConversion: record.importConversion === 'browser-managed-srgb' ? 'browser-managed-srgb' : normalized.importConversion,
  };
}

function shortString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim().slice(0, 160)
    : fallback;
}

function nullableShortString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim().slice(0, 160) : null;
}

function finiteNonNegativeInteger(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

