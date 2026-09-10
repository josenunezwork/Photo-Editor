import { unzlibSync } from 'fflate';

export const MAX_EMBEDDED_ICC_PROFILE_BYTES = 16 * 1024 * 1024;

const MAX_COMPRESSED_PNG_ICC_PROFILE_BYTES = MAX_EMBEDDED_ICC_PROFILE_BYTES + 64 * 1024;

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

const SRGB_PROFILE: ColorProfileSummary = {
  byteLength: 0,
  colorSpace: 'RGB',
  fingerprint: null,
  name: 'sRGB IEC61966-2.1',
  pcs: 'XYZ',
  source: 'declared-srgb',
  version: null,
};

const UNMANAGED_PROFILE: ColorProfileSummary = {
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
 * `unzlibSync` below inflates into a caller-supplied
 * `MAX_EMBEDDED_ICC_PROFILE_BYTES + 1` sentinel buffer and returns a short view
 * over it, so an uncopied 3 KB profile would retain 16 MiB. `createDocument`
 * copies with `.slice()` and `extractPngProfile` now copies too, which is what
 * makes the document's charge exact; this function stays honest for any view
 * that was not copied.
 *
 * A resizable buffer is charged at its maximum capacity, matching
 * `retainedSelectionBufferBytes` in `@/model/Selection`: a buffer that can grow
 * after admission has to be billed at what it may become, not at what it is.
 */
export function embeddedColorProfileRetainedBytes(profile: Uint8Array | null | undefined): number {
  if (!profile) {
    return 0;
  }

  const buffer = profile.buffer;
  const maxByteLength = intrinsicBufferMaxByteLength(ArrayBuffer.prototype, buffer)
    ?? (typeof SharedArrayBuffer === 'undefined'
      ? null
      : intrinsicBufferMaxByteLength(SharedArrayBuffer.prototype, buffer));
  const bytes = maxByteLength ?? buffer.byteLength;

  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : Number.MAX_SAFE_INTEGER;
}

function intrinsicBufferMaxByteLength(prototype: object, buffer: ArrayBufferLike): number | null {
  try {
    const getter = Object.getOwnPropertyDescriptor(prototype, 'maxByteLength')?.get;
    const value = getter?.call(buffer);
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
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

export function extractColorProfileFromBytes(bytes: Uint8Array): ExtractedColorProfile {
  const container = detectContainer(bytes);

  try {
    const embedded = container === 'png'
      ? extractPngProfile(bytes)
      : container === 'jpeg'
        ? extractJpegProfile(bytes)
        : container === 'webp'
          ? extractWebpProfile(bytes)
          : null;

    if (embedded?.data) {
      return {
        container,
        data: embedded.data,
        summary: summarizeIccProfile(embedded.data, 'name' in embedded ? embedded.name : undefined),
      };
    }

    if (embedded?.declaredSrgb) {
      return { container, data: null, summary: { ...SRGB_PROFILE } };
    }
  } catch {
    // A malformed ancillary profile must not make an otherwise decodable image impossible to open.
  }

  return { container, data: null, summary: { ...UNMANAGED_PROFILE } };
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

function detectContainer(bytes: Uint8Array): ImageContainer {
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG\r') {
    return 'png';
  }

  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'jpeg';
  }

  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'webp';
  }

  return 'unknown';
}

function extractPngProfile(bytes: Uint8Array): { data: Uint8Array | null; declaredSrgb: boolean; name?: string } | null {
  let offset = 8;
  let declaredSrgb = false;

  while (offset + 12 <= bytes.length) {
    const length = readU32(bytes, offset);
    const type = ascii(bytes, offset + 4, 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;

    if (dataEnd + 4 > bytes.length) {
      break;
    }

    if (type === 'sRGB') {
      declaredSrgb = true;
    }

    if (type === 'iCCP') {
      const payload = bytes.subarray(dataStart, dataEnd);
      const separator = payload.indexOf(0);

      if (separator > 0 && separator + 2 <= payload.length && payload[separator + 1] === 0) {
        const compressedProfile = payload.subarray(separator + 2);

        if (compressedProfile.byteLength > MAX_COMPRESSED_PNG_ICC_PROFILE_BYTES) {
          throw new Error('PNG iCCP compressed profile exceeds the supported size limit.');
        }

        const profile = unzlibSync(compressedProfile, {
          // fflate truncates to a caller-provided output buffer. The sentinel
          // byte distinguishes an accepted 16 MiB profile from any larger
          // expansion without ever allocating the attacker-declared output.
          out: new Uint8Array(MAX_EMBEDDED_ICC_PROFILE_BYTES + 1),
        });

        if (profile.byteLength > MAX_EMBEDDED_ICC_PROFILE_BYTES) {
          throw new Error('PNG iCCP profile expands beyond the supported size limit.');
        }

        return {
          // fflate hands back a short view over the sentinel-sized output
          // buffer above, so returning it uncopied would retain
          // MAX_EMBEDDED_ICC_PROFILE_BYTES + 1 for as long as any caller holds
          // the profile. Copy to an exactly-sized buffer instead.
          data: profile.slice(),
          declaredSrgb,
          name: ascii(payload, 0, separator),
        };
      }
    }

    offset = dataEnd + 4;
  }

  return declaredSrgb ? { data: null, declaredSrgb } : null;
}

function extractJpegProfile(bytes: Uint8Array): { data: Uint8Array; declaredSrgb: false } | null {
  const chunks = new Map<number, Uint8Array>();
  let expectedChunks = 0;
  let profileBytes = 0;
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }

    const marker = bytes[offset + 1];
    offset += 2;

    if (marker === undefined || marker === 0xd9 || marker === 0xda) {
      break;
    }

    if (marker === 0x00 || marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) {
      continue;
    }

    const length = readU16(bytes, offset);
    const segmentStart = offset + 2;
    const segmentEnd = offset + length;

    if (length < 2 || segmentEnd > bytes.length) {
      break;
    }

    if (marker === 0xe2 && ascii(bytes, segmentStart, 12) === 'ICC_PROFILE\0') {
      const sequence = bytes[segmentStart + 12] ?? 0;
      const count = bytes[segmentStart + 13] ?? 0;

      if (sequence > 0 && count > 0) {
        const chunk = bytes.subarray(segmentStart + 14, segmentEnd);
        const priorChunk = chunks.get(sequence);
        const nextProfileBytes = profileBytes - (priorChunk?.byteLength ?? 0) + chunk.byteLength;

        if (nextProfileBytes > MAX_EMBEDDED_ICC_PROFILE_BYTES) {
          throw new Error('JPEG ICC profile exceeds the supported size limit.');
        }

        expectedChunks = Math.max(expectedChunks, count);
        chunks.set(sequence, chunk);
        profileBytes = nextProfileBytes;
      }
    }

    offset = segmentEnd;
  }

  if (expectedChunks === 0 || chunks.size !== expectedChunks) {
    return null;
  }

  const ordered: Uint8Array[] = [];

  for (let index = 1; index <= expectedChunks; index += 1) {
    const chunk = chunks.get(index);

    if (!chunk) {
      return null;
    }

    ordered.push(chunk);
  }

  return { data: concatBytes(ordered), declaredSrgb: false };
}

function extractWebpProfile(bytes: Uint8Array): { data: Uint8Array; declaredSrgb: false } | null {
  let offset = 12;

  while (offset + 8 <= bytes.length) {
    const type = ascii(bytes, offset, 4);
    const length = readU32Le(bytes, offset + 4);
    const start = offset + 8;
    const end = start + length;

    if (end > bytes.length) {
      break;
    }

    if (type === 'ICCP') {
      if (length > MAX_EMBEDDED_ICC_PROFILE_BYTES) {
        throw new Error('WebP ICC profile exceeds the supported size limit.');
      }

      return { data: bytes.slice(start, end), declaredSrgb: false };
    }

    offset = end + (length % 2);
  }

  return null;
}

function summarizeIccProfile(bytes: Uint8Array, containerName?: string): ColorProfileSummary {
  const validHeader = bytes.length >= 128 && ascii(bytes, 36, 4) === 'acsp';
  const major = validHeader ? bytes[8] ?? 0 : 0;
  const minorBugfix = validHeader ? bytes[9] ?? 0 : 0;
  const minor = minorBugfix >> 4;
  const bugfix = minorBugfix & 0x0f;
  const embeddedName = validHeader ? profileDescription(bytes) : null;

  return {
    byteLength: bytes.length,
    colorSpace: validHeader ? ascii(bytes, 16, 4).trim() || null : null,
    fingerprint: fnv1a(bytes),
    name: embeddedName || containerName || 'Embedded ICC profile',
    pcs: validHeader ? ascii(bytes, 20, 4).trim() || null : null,
    source: 'embedded',
    version: validHeader ? `${major.toString()}.${minor.toString()}.${bugfix.toString()}` : null,
  };
}

function profileDescription(bytes: Uint8Array): string | null {
  // ICC bytes are untrusted input. Never iterate the declared tag count past
  // the table entries that can actually fit in this profile: a forged
  // 0xffffffff count would otherwise turn profile inspection into a long
  // synchronous loop before the image can open.
  const declaredTagCount = readU32(bytes, 128);
  const availableTagCount = Math.max(0, Math.floor((bytes.length - 132) / 12));
  const tagCount = Math.min(declaredTagCount, availableTagCount);

  for (let index = 0; index < tagCount; index += 1) {
    const entry = 132 + index * 12;

    if (ascii(bytes, entry, 4) !== 'desc') {
      continue;
    }

    const offset = readU32(bytes, entry + 4);
    const size = readU32(bytes, entry + 8);

    if (offset + size > bytes.length || ascii(bytes, offset, 4) !== 'desc') {
      continue;
    }

    const length = readU32(bytes, offset + 8);

    if (length > 1 && offset + 12 + length <= bytes.length) {
      return ascii(bytes, offset + 12, length - 1).trim() || null;
    }
  }

  return null;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let result = '';

  for (let index = 0; index < length && offset + index < bytes.length; index += 1) {
    result += String.fromCharCode(bytes[offset + index] ?? 0);
  }

  return result;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (((bytes[offset] ?? 0) * 0x1000000) + ((bytes[offset + 1] ?? 0) << 16) + ((bytes[offset + 2] ?? 0) << 8) + (bytes[offset + 3] ?? 0)) >>> 0;
}

function readU32Le(bytes: Uint8Array, offset: number): number {
  return (((bytes[offset + 3] ?? 0) * 0x1000000) + ((bytes[offset + 2] ?? 0) << 16) + ((bytes[offset + 1] ?? 0) << 8) + (bytes[offset] ?? 0)) >>> 0;
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;

  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }

  return result;
}

function fnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;

  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}
