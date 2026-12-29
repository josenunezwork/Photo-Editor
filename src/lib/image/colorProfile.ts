import { concatenateBytes as concatBytes } from '@/lib/bytes';
import { Inflate, inflateSync, Unzlib, unzlibSync } from 'fflate';
import { MAX_EMBEDDED_ICC_PROFILE_BYTES, SRGB_PROFILE, UNMANAGED_PROFILE, type ColorProfileSummary, type ExtractedColorProfile, type ImageContainer } from './documentColorSettings';
import { extractIsobmffColorProfile, isAvifContainer } from './isobmffColorProfile';
import { resolveTiffProfile, tiffProfileChannels } from './tiffIcc';
export * from './documentColorSettings';

const MAX_COMPRESSED_PNG_ICC_PROFILE_BYTES = MAX_EMBEDDED_ICC_PROFILE_BYTES + 64 * 1024;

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

  if (container === 'unknown') {
    const tiffProfile = extractTiffProfile(bytes);
    if (tiffProfile) return { container, ...tiffProfile };
    const avifProfile = extractAvifProfile(bytes);
    if (avifProfile) return { container, ...avifProfile };
  }

  return { container, data: null, summary: { ...UNMANAGED_PROFILE } };
}

export const TIFF_PROFILE_NOT_APPLIED = 'Embedded profile not applied (treated as sRGB)';

/** An AVIF whose ISO-BMFF `colr` box declares an embedded ICC (`prof`/`rICC`) or wide-gamut SDR `nclx` profile. */
function extractAvifProfile(bytes: Uint8Array): { data: Uint8Array; summary: ColorProfileSummary } | null {
  if (!isAvifContainer(bytes)) return null;
  const data = extractIsobmffColorProfile(bytes, MAX_EMBEDDED_ICC_PROFILE_BYTES);
  if (!data) return null;
  return { data, summary: summarizeIccProfile(data) };
}

/**
 * A TIFF whose first image directory carries an ICC profile (tag 34675). The decision is the TIFF
 * decoder's own (`resolveTiffProfile`, same channels): a profile it applies (or finds sRGB-equivalent)
 * is reported and kept like a PNG/JPEG embedded profile, since the pixels were converted to sRGB. A
 * profile it falls back on (unreadable, LUT-only, mismatched) is summarised as not applied and
 * not kept (`data` null): those pixels were read as sRGB. Never throws.
 */
function extractTiffProfile(bytes: Uint8Array): { data: Uint8Array | null; summary: ColorProfileSummary } | null {
  if (bytes.length < 8) return null;
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  if (!little && !(bytes[0] === 0x4d && bytes[1] === 0x4d)) return null;
  const u16 = (at: number) => (little ? ((bytes[at + 1] ?? 0) << 8) | (bytes[at] ?? 0) : readU16(bytes, at));
  const u32 = (at: number) => (little ? readU32Le(bytes, at) : readU32(bytes, at));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  const entries = u16(ifd);
  let photometric = -1;
  let icc = null as { type: number; length: number; offset: number } | null;
  for (let index = 0; index < entries && ifd + 14 + index * 12 <= bytes.length; index += 1) {
    const entry = ifd + 2 + index * 12;
    const tag = u16(entry);
    if (tag === 262) photometric = u16(entry + 8);
    if (tag !== 34675) continue;
    const length = u32(entry + 4);
    if (length === 0) return null;
    icc = { type: u16(entry + 2), length, offset: length <= 4 ? entry + 8 : u32(entry + 8) };
  }
  if (!icc) return null;
  // Byte-sized field types, as the decoder reads them (BYTE, ASCII, SBYTE, UNDEFINED).
  const readable = [1, 2, 6, 7].includes(icc.type) && icc.length <= MAX_EMBEDDED_ICC_PROFILE_BYTES && icc.offset + icc.length <= bytes.length;
  const profile = readable ? bytes.subarray(icc.offset, icc.offset + icc.length) : null;
  const status = profile ? resolveTiffProfile(profile, tiffProfileChannels(photometric)).status : 'ignored';
  if (profile && (status === 'applied' || status === 'srgb')) {
    const data = profile.slice();
    return { data, summary: summarizeIccProfile(data) };
  }
  const details = profile ? summarizeIccProfile(profile) : UNMANAGED_PROFILE;
  return { data: null, summary: { ...details, name: TIFF_PROFILE_NOT_APPLIED, source: 'unmanaged' } };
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

        const profile = inflateWithin(compressedProfile, MAX_EMBEDDED_ICC_PROFILE_BYTES, true);

        if (profile.byteLength > MAX_EMBEDDED_ICC_PROFILE_BYTES) {
          throw new Error('PNG iCCP profile expands beyond the supported size limit.');
        }

        return {
          // `inflateWithin` hands back a short view over a limit-sized
          // buffer, so returning it uncopied would retain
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

/** Exported alone for the image workers, which must not carry the other containers' readers. */
export function extractWebpProfile(bytes: Uint8Array): { data: Uint8Array; declaredSrgb: false } | null {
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

export function summarizeIccProfile(bytes: Uint8Array, containerName?: string): ColorProfileSummary {
  const validHeader = bytes.length >= 128 && ascii(bytes, 36, 4) === 'acsp';
  // Shorter than the size it states: cut off, and the browser refuses it whole. Only `version` says so; the command line's guards read the rest.
  const usable = validHeader && readU32(bytes, 0) <= bytes.length;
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
    version: usable ? `${major.toString()}.${minor.toString()}.${bugfix.toString()}` : null,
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

    if (offset + size > bytes.length) {
      continue;
    }

    // ICC v4 profiles (Apple's Display P3 among them) name themselves with a localized Unicode tag.
    if (ascii(bytes, offset, 4) === 'mluc') {
      const localized = localizedDescription(bytes.subarray(offset, offset + size));
      if (localized) return localized;
      continue;
    }

    if (ascii(bytes, offset, 4) !== 'desc') {
      continue;
    }

    const length = readU32(bytes, offset + 8);

    if (length > 1 && offset + 12 + length <= bytes.length) {
      return ascii(bytes, offset + 12, length - 1).trim() || null;
    }
  }

  return null;
}

const MAX_PROFILE_NAME_CHARS = 120;

/** The first name in a `multiLocalizedUnicodeType` tag, preferring English. Untrusted input: every read is bounded. */
function localizedDescription(tag: Uint8Array): string | null {
  if (tag.length < 16 || readU32(tag, 12) < 12) return null;
  const recordSize = readU32(tag, 12);
  const records = Math.min(readU32(tag, 8), Math.floor((tag.length - 16) / recordSize), 64);
  let chosen = -1;
  for (let index = 0; index < records; index += 1) {
    if (chosen < 0) chosen = index;
    if (ascii(tag, 16 + index * recordSize, 2) === 'en') { chosen = index; break; }
  }
  if (chosen < 0) return null;
  const record = 16 + chosen * recordSize;
  const length = readU32(tag, record + 4);
  const start = readU32(tag, record + 8);
  if (start + length > tag.length) return null;
  let text = '';
  for (let at = start; at + 1 < start + length && text.length < MAX_PROFILE_NAME_CHARS; at += 2) {
    const unit = ((tag[at] ?? 0) << 8) | (tag[at + 1] ?? 0);
    if (unit === 0) break;
    text += String.fromCharCode(unit);
  }
  return text.trim() || null;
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

function fnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;

  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Deflate expands at most about 1,032:1, so this much input is at most about 66 MB of work however it was built. */
const ONE_CALL_BYTES = 64 * 1024;
/** fflate holds a whole slice's output, in a buffer that doubles and a copy of it: at 64 KB a slice that was 280 MB. */
const SLICE_BYTES = 16 * 1024;
/** Input that gives nothing out for this long has ended, or never will. fflate keeps and recopies it. */
const MAX_IDLE_BYTES = 256 * 1024;

/**
 * Unpacks a deflate (or zlib) stream from a file nobody vouches for: at most `limit + 1` bytes, so a longer result means
 * "too long". fflate's fixed-output call keeps to its buffer but still unpacks everything, and 3 MB can hold minutes of
 * that; so a larger stream is fed in slices and dropped once it passes the limit. Throws on damaged data.
 */
export function inflateWithin(data: Uint8Array, limit: number, zlib = false): Uint8Array {
  const out = new Uint8Array(limit + 1);
  if (data.length <= ONE_CALL_BYTES) return (zlib ? unzlibSync : inflateSync)(data, { out });
  let written = 0;
  const stream = new (zlib ? Unzlib : Inflate)((chunk) => {
    const part = chunk.subarray(0, out.length - written);
    out.set(part, written);
    written += part.length;
  });
  let idle = 0;
  for (let at = 0; at < data.length && written <= limit; at += SLICE_BYTES) {
    const before = written;
    stream.push(data.subarray(at, at + SLICE_BYTES), at + SLICE_BYTES >= data.length);
    idle = written > before ? 0 : idle + SLICE_BYTES;
    if (idle > MAX_IDLE_BYTES) throw new Error('The compressed data does not end where it should.');
  }
  return out.subarray(0, written);
}
