import { inflateSync } from 'node:zlib';
import { decodeSource, type Raster } from '../graphicsPack/decode';
import { decodeSourceSrgb, sniffFormat, sniffHeic } from '../marketplaceBatch/decode';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { parseCaptureMetadata } from '@/lib/library/captureMetadata';
import { CAPS } from './contract';

type Format = NonNullable<ReturnType<typeof sniffFormat>>;
export type Admission =
  | { ok: true; raster: Raster; preview: 'png' | 'jpg' | 'webp'; colorProfile: string | null }
  | { ok: false; width: number; height: number; reason: string };
const NEEDS_BROWSER = 'needs-browser-decoder';
const RESAVE = 'Open it in a photo editor and save it as an sRGB JPEG or PNG';

/** Real photos have about ten scans. A few bytes can ask for one more pass over every pixel, thousands of times. */
const MAX_JPEG_SCANS = 200;

/**
 * Whether pngjs can be given this PNG. It obeys the last of several headers, whatever the first one said, and inflates
 * interlaced data without a limit: a 100 KB file could take 16 GB. Checked before every pngjs decode, masks included.
 */
export function boundedPng(bytes: Buffer): boolean {
  const data: Buffer[] = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8);
    if ((type === 'IHDR') !== (at === 8)) return false;
    if (type === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length));
    if (type === 'IEND') break;
    at += 12 + length;
  }
  if (bytes.length < 33 || bytes[28] === 0) return true;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20), channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[bytes[25]!];
  if (!channels) return false;
  // Seven passes, each with whole-byte rows and a filter byte a row, never exceed this.
  const most = Math.ceil(width * height * channels * bytes[24]! / 8) + 14 * (height + 8);
  try { inflateSync(Buffer.concat(data), { maxOutputLength: most }); return true; } catch { return false; }
}
interface Container { profile: boolean; conflicting: boolean; wideCicp: boolean; animated: boolean; scans: number; exif: Uint8Array | null }
/** What the file declares ahead of its pixels. Every step moves forward and stops at the first length past the end. */
function container(bytes: Buffer, format: Format): Container {
  const found: Container = { profile: false, conflicting: false, wideCicp: false, animated: false, scans: 0, exif: null };
  if (format === 'jpeg') {
    const parts = new Map<number, Buffer>();
    for (let at = 2; at + 4 <= bytes.length;) {
      if (bytes[at] !== 0xff) { at++; continue; }
      const marker = bytes[at + 1]!;
      if (marker === 0xff) { at++; continue; }
      if (marker === 0xd9) break;
      if (marker === 0xda && ++found.scans > MAX_JPEG_SCANS) break;
      if (marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
      const next = at + 2 + Math.max(2, bytes.readUInt16BE(at + 2));
      if (!found.scans && marker === 0xe2 && bytes.toString('latin1', at + 4, at + 16) === 'ICC_PROFILE\0') {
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
    // Primaries other than BT.709, or a curve that is not an ordinary SDR one (PQ, HLG, linear).
    if (type === 'cICP' && at + 10 <= bytes.length) found.wideCicp = bytes[at + 8] !== 1 || ![1, 6, 13, 14, 15].includes(bytes[at + 9]!);
    if (type === 'acTL' || type === 'ANIM') found.animated = true;
    if (type === 'eXIf') found.exif = bytes.subarray(at + 8, Math.min(bytes.length, at + 8 + length));
    at += png ? 12 + length : 8 + length + (length % 2);
  }
  return found;
}
/** The shared decoders read a profile they cannot parse as sRGB, as browsers do; an unattended crop must not. */
function unreadableProfile(bytes: Buffer): boolean {
  const { data } = extractColorProfileFromBytes(bytes);
  return !data || data.length < 132 || Buffer.from(data.subarray(36, 40)).toString('latin1') !== 'acsp';
}
const cleanName = (name: string): string => name.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, '').trim().slice(0, 60) || 'unnamed';

/** Reasons start with a stable code, then say in words what is wrong and what to do. */
function plainReason(reason: string, profile: string): string {
  if (reason === NEEDS_BROWSER || reason.startsWith('icc-') || reason.startsWith('cmyk-decoder')) {
    return `colour-profile-unsupported: The colour profile "${profile}" cannot be converted here. ${RESAVE}.`;
  }
  if (reason.startsWith('cmyk-unsupported')) return `cmyk-without-profile: This is a CMYK photo with no colour profile, so its colours are unknown. ${RESAVE}.`;
  if (reason.startsWith('jpeg-precision')) return `jpeg-precision-unsupported: Only 8-bit JPEGs are supported. ${RESAVE}.`;
  return 'photo-unreadable: The file is damaged or incomplete. Export or download it again.';
}

/**
 * Opaque, upright sRGB pixels of one ordinary shop photo, or why it is held. Files the strict native codec takes keep
 * its exact pixels; the rest go through the decoder `marketplace:batch` uses, which converts colour profiles to sRGB.
 */
export async function admitPhoto(bytes: Buffer): Promise<Admission> {
  const held = (reason: string, size = { width: 0, height: 0 }): Admission => ({ ok: false, ...size, reason });
  const format = sniffFormat(bytes);
  if (!format) {
    return held(sniffHeic(bytes) ? 'heic-unsupported: HEIC photos cannot be shown on the review page. Export this one as JPEG.'
      : 'not-a-photo: The file is not a JPEG, PNG or WebP image.');
  }
  // Headers only: an oversized photo is refused before any decoder allocates for it.
  const size = await probeImageMetadataDimensionsFast(new Blob([new Uint8Array(bytes)]));
  if (!size) return held(plainReason('', ''));
  const { width, height } = size;
  if (width > CAPS.side || height > CAPS.side || width * height > CAPS.sourcePixels) {
    return held(`too-large: ${width} × ${height} px (${(width * height / 1e6).toFixed(1)} megapixels). The limit is ${CAPS.sourcePixels / 1e6} megapixels and ${CAPS.side} px a side. Save a smaller copy.`, size);
  }
  const declared = container(bytes, format);
  if (declared.animated) return held('animated: This is an animation, not a single photo. Save the frame you want as PNG or JPEG.', size);
  if (declared.scans > MAX_JPEG_SCANS || (format === 'png' && !boundedPng(bytes))) return held(plainReason('', ''), size);
  if (declared.conflicting || (declared.profile && unreadableProfile(bytes))) {
    return held(`colour-profile-unreadable: The colour profile inside this file is damaged, so its colours are unknown. ${RESAVE}.`, size);
  }
  if (declared.exif && (parseCaptureMetadata(declared.exif)?.orientation ?? 1) !== 1) {
    return held('png-rotated: This PNG carries a rotation note that programs read differently. Save it upright.', size);
  }
  if (format === 'png' && bytes[24] === 16) return held('png-16-bit: This PNG has 16 bits a channel. Save it as an 8-bit PNG or a JPEG.', size);
  let raster = await decodeSource(bytes).catch(() => null), colorProfile: string | null = null;
  if (!raster) {
    const decoded = await decodeSourceSrgb(bytes, () => Promise.reject(new Error(NEEDS_BROWSER)))
      .catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : '' }));
    if (!decoded.ok) return held(plainReason(decoded.reason, cleanName(extractColorProfileFromBytes(bytes).summary.name)), size);
    const { source } = decoded;
    raster = { format: format === 'jpeg' ? 'jpeg' : 'png', width: source.width, height: source.height, data: source.rgba };
    colorProfile = source.colorProfile ? cleanName(source.colorProfile) : null;
    // The decoder reads these two as sRGB without saying so: HDR or unknown cICP colour, and a grey profile on colour pixels.
    if (!colorProfile && (declared.wideCicp || (declared.profile && extractColorProfileFromBytes(bytes).summary.colorSpace === 'GRAY'))) {
      return held(plainReason(NEEDS_BROWSER, declared.wideCicp ? 'PNG cICP' : cleanName(extractColorProfileFromBytes(bytes).summary.name)), size);
    }
  }
  for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i] !== 255) {
    return held('source-alpha-not-opaque: Parts of this photo are transparent. Put it on a solid background first.', { width: raster.width, height: raster.height });
  }
  return { ok: true, raster, preview: format === 'jpeg' ? 'jpg' : format, colorProfile };
}
