import { decodeSource, type Raster } from '../graphicsPack/decode';
import { decodeSourceSrgb, sniffFormat, sniffHeic } from '../marketplaceBatch/decode';
import { boundedPng, declaredContainer, oversizedPngProfile } from '../marketplaceBatch/sourceGuard';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { parseCaptureMetadata } from '@/lib/library/captureMetadata';
import { CAPS } from './contract';

export type Admission =
  | { ok: true; raster: Raster; preview: 'png' | 'jpg' | 'webp'; colorProfile: string | null }
  | { ok: false; width: number; height: number; reason: string };
const NEEDS_BROWSER = 'needs-browser-decoder';
const RESAVE = 'Open it in a photo editor and save it as an sRGB JPEG or PNG';

/** The shared decoders read a profile they cannot parse as sRGB, as browsers do; an unattended crop must not. */
function unreadableProfile(bytes: Buffer): boolean {
  const { data } = extractColorProfileFromBytes(bytes);
  return !data || data.length < 132 || Buffer.from(data.subarray(36, 40)).toString('latin1') !== 'acsp';
}
const cleanName = (name: string): string => name.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, '').trim().slice(0, 60) || 'unnamed';

/** Reasons start with a stable code, then say in words what is wrong and what to do. */
function plainReason(reason: string, profile: string): string {
  if (reason === NEEDS_BROWSER || reason.startsWith('icc-') || reason.startsWith('colour-') || reason.startsWith('cmyk-decoder')) {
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
  const declared = declaredContainer(bytes, format);
  if (declared.animated) return held('animated: This is an animation, not a single photo. Save the frame you want as PNG or JPEG.', size);
  if (declared.tooManyScans || (format === 'png' && !boundedPng(bytes))) return held(plainReason('', ''), size);
  if (declared.conflicting || (declared.profile && ((format === 'png' && oversizedPngProfile(bytes)) || unreadableProfile(bytes)))) {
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
    if (!decoded.ok) return held(plainReason(decoded.reason, declared.wideCicp ? 'PNG cICP' : cleanName(extractColorProfileFromBytes(bytes).summary.name)), size);
    const { source } = decoded;
    raster = { format: format === 'jpeg' ? 'jpeg' : 'png', width: source.width, height: source.height, data: source.rgba };
    colorProfile = source.colorProfile ? cleanName(source.colorProfile) : null;
  }
  for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i] !== 255) {
    return held('source-alpha-not-opaque: Parts of this photo are transparent. Put it on a solid background first.', { width: raster.width, height: raster.height });
  }
  return { ok: true, raster, preview: format === 'jpeg' ? 'jpg' : format, colorProfile };
}
