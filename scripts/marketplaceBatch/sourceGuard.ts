/**
 * What a photo file may ask of the decoders, checked from its bytes before any of them runs. A few hundred kilobytes can
 * otherwise take gigabytes (a PNG with a second header, or interlaced data far larger than its size) or minutes (a JPEG
 * with thousands of scans). `decodeSource` applies this to every photo; a mask or other PNG from disk goes through
 * `readPng`, never through `PNG.sync.read` directly.
 */
import { constants, inflateRawSync, inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { MAX_EMBEDDED_ICC_PROFILE_BYTES } from '@/lib/image/documentColorSettings';

export const MAX_SOURCE_PIXELS = 64_000_000;
/** Real photos have about ten scans. A few bytes can ask for one more pass over every pixel, thousands of times. */
const MAX_JPEG_SCANS = 200;

const view = (bytes: Uint8Array): Buffer => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/**
 * Whether reading this PNG's colour profile would unpack more than a profile may take. The reader (fflate) keeps 16 MiB
 * but unpacks all of it: 3 MB took 30 s. It takes the first profile with a name and compression method 0, even one after
 * the end marker, and streams zlib calls invalid, so when zlib gives up only a small one passes (64 KB is 66 MB at most).
 */
export function oversizedPngProfile(source: Uint8Array): boolean {
  const bytes = view(source);
  for (let at = 8; at + 12 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    if (bytes.toString('latin1', at + 4, at + 8) !== 'iCCP') continue;
    const body = bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)), end = body.indexOf(0);
    if (end < 1 || body[end + 1] !== 0) continue;
    const compressed = body.subarray(end + 2);
    try {
      inflateRawSync(compressed.subarray(2), { maxOutputLength: MAX_EMBEDDED_ICC_PROFILE_BYTES, finishFlush: constants.Z_SYNC_FLUSH });
      return false;
    } catch (error) { return compressed.length > 64 * 1024 || (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE'; }
  }
  return false;
}

/**
 * Whether the decoders can be given this PNG. pngjs obeys the last of several headers, whatever the first one said,
 * inflates interlaced data without a limit, and fills rows the file does not hold with whatever was in memory. The pixel
 * data is therefore inflated once here, no further than its size allows.
 */
export function boundedPng(source: Uint8Array): boolean {
  const bytes = view(source), data: Buffer[] = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8);
    if ((type === 'IHDR') !== (at === 8)) return false;
    if (type === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length));
    if (type === 'IEND') break;
    at += 12 + length;
  }
  if (bytes.length < 33) return true;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20), channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[bytes[25]!];
  if (!channels) return false;
  const bits = channels * bytes[24]!, compressed = Buffer.concat(data);
  if (bytes[28] === 0) {
    const whole = height * (Math.ceil(width * bits / 8) + 1);
    // Data past the last row is ignored by pngjs, and it refuses other invalid data itself.
    try { return inflateSync(compressed, { maxOutputLength: whole, finishFlush: constants.Z_SYNC_FLUSH }).length === whole; } catch { return true; }
  }
  // Seven passes, each with whole-byte rows and a filter byte a row, never exceed this.
  const most = Math.ceil(width * height * bits / 8) + 14 * (height + 8);
  try { inflateSync(compressed, { maxOutputLength: most }); return true; } catch { return false; }
}

/** `PNG.sync.read` for a file nobody vouches for: refuses, with a plain reason, before anything is allocated for it. */
export function readPng(bytes: Uint8Array): PNG {
  const input = view(bytes);
  if (input.length >= 33 && input.readUInt32BE(16) * input.readUInt32BE(20) > MAX_SOURCE_PIXELS) {
    throw new Error(`too-large: the PNG is over ${MAX_SOURCE_PIXELS / 1e6} megapixels`);
  }
  if (!boundedPng(input)) throw new Error(PNG_REFUSED);
  return PNG.sync.read(input);
}

export interface DeclaredContainer {
  readonly profile: boolean;
  /** Two different JPEG profile segments with one number: readers disagree about which one counts. */
  readonly conflicting: boolean;
  /** cICP primaries other than BT.709, or a curve that is not an ordinary SDR one (PQ, HLG, linear). */
  readonly wideCicp: boolean;
  readonly animated: boolean;
  readonly tooManyScans: boolean;
  readonly exif: Uint8Array | null;
}

/** What the file declares around its pixels. Every step moves forward and stops at the first length past the end. */
export function declaredContainer(source: Uint8Array, format: 'jpeg' | 'png' | 'webp'): DeclaredContainer {
  const bytes = view(source);
  const found = { profile: false, conflicting: false, wideCicp: false, animated: false, tooManyScans: false, exif: null as Uint8Array | null };
  if (format === 'jpeg') {
    const parts = new Map<number, Buffer>();
    let scans = 0;
    for (let at = 2; at + 4 <= bytes.length;) {
      if (bytes[at] !== 0xff) {
        at = bytes.indexOf(0xff, at);
        if (at < 0) break;
        continue;
      }
      const marker = bytes[at + 1]!;
      if (marker === 0xff) { at++; continue; }
      if (marker === 0xd9) break;
      if (marker === 0xda && ++scans > MAX_JPEG_SCANS) { found.tooManyScans = true; break; }
      if (marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
      const next = at + 2 + Math.max(2, bytes.readUInt16BE(at + 2));
      if (!scans && marker === 0xe2 && bytes.toString('latin1', at + 4, at + 16) === 'ICC_PROFILE\0') {
        found.profile = true;
        const part = bytes.subarray(at + 18, next), earlier = parts.get(bytes[at + 16]!);
        if (earlier && !earlier.equals(part)) found.conflicting = true;
        parts.set(bytes[at + 16]!, part);
      }
      at = next;
    }
    return found;
  }
  const png = format === 'png';
  for (let at = png ? 8 : 12; at + 8 <= bytes.length;) {
    const length = png ? bytes.readUInt32BE(at) : bytes.readUInt32LE(at + 4);
    const type = png ? bytes.toString('latin1', at + 4, at + 8) : bytes.toString('latin1', at, at + 4);
    if (type === 'iCCP' || type === 'ICCP') found.profile = true;
    if (type === 'cICP' && at + 10 <= bytes.length) found.wideCicp = bytes[at + 8] !== 1 || ![1, 6, 13, 14, 15].includes(bytes[at + 9]!);
    if (type === 'acTL' || type === 'ANIM') found.animated = true;
    if (type === 'eXIf') found.exif = bytes.subarray(at + 8, Math.min(bytes.length, at + 8 + length));
    at += png ? 12 + length : 8 + length + (length % 2);
  }
  return found;
}

const RESAVE = 'Open it in a photo editor and save it as an sRGB JPEG or PNG.';
const PNG_REFUSED = 'photo-unsafe: This PNG is damaged, has a second header, or unpacks to more data than its size allows. Export it again.';

/** Why the decoders must not be given this file, or null. The caller has already checked the header's pixel count. */
export function refusal(bytes: Uint8Array, format: 'jpeg' | 'png', declared: DeclaredContainer): string | null {
  if (declared.tooManyScans) return `photo-unsafe: This JPEG asks for more than ${MAX_JPEG_SCANS} passes over its pixels; a photo has about ten. Export it again.`;
  if (format === 'png' && !boundedPng(bytes)) return PNG_REFUSED;
  if (format === 'png' && oversizedPngProfile(bytes)) return `photo-unsafe: The colour profile inside this PNG is damaged or far larger than a real one. ${RESAVE}`;
  if (declared.conflicting) return `colour-profile-conflicting: This file carries two different colour profiles, so its colours are unknown. ${RESAVE}`;
  return null;
}

/** Why pixels about to be read as sRGB are not sRGB, or null. For a file whose colour the decoder could not convert. */
export function unreadColour(declared: DeclaredContainer, greyProfileOnColour: string | null): string | null {
  if (declared.wideCicp) return `colour-space-unsupported: This PNG says its colours are HDR or wide gamut (cICP), which cannot be converted here. ${RESAVE}`;
  if (greyProfileOnColour) return `colour-profile-mismatch: This colour photo carries the greyscale profile "${greyProfileOnColour}", so its colours are unknown. ${RESAVE}`;
  return null;
}
