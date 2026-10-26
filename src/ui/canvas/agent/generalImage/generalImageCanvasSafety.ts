import { GENERAL_IMAGE_LIMITS, type GeneralImagePixels, type GeneralImageSourceBinding } from '@/lib/automation/generalImage/types';

/** The general-image canvas boundary accepts only an exact, bounded RGBA8 frame. */
export function generalImagePixelsAreAdmissible(pixels: GeneralImagePixels): boolean {
  if (!Number.isSafeInteger(pixels.width) || !Number.isSafeInteger(pixels.height)
    || pixels.width < 1 || pixels.height < 1 || pixels.width * pixels.height > GENERAL_IMAGE_LIMITS.maxPixels) {
    return false;
  }
  const expectedBytes = pixels.width * pixels.height * 4;
  const paddedLength = Math.ceil(expectedBytes / 3) * 4;
  return pixels.rgbaBase64.length === paddedLength && /^[A-Za-z0-9+/]*={0,2}$/.test(pixels.rgbaBase64);
}

export function generalImageDimensionsAreAdmissible(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && width > 0 && height > 0 && width * height <= GENERAL_IMAGE_LIMITS.maxPixels;
}

/** Overlay transport may contain opaque paint or exact transparent zeroes only. */
export function generalImageOverlayPixelsAreSparse(rgba: Uint8Array): boolean {
  for (let offset = 0; offset < rgba.length; offset += 4) {
    const alpha = rgba[offset + 3];
    if (alpha !== 0 && alpha !== 255) return false;
    if (alpha === 0 && (rgba[offset] !== 0 || rgba[offset + 1] !== 0 || rgba[offset + 2] !== 0)) return false;
  }
  return true;
}

/** Identity, revision, and renderer generation form the non-reusable source binding. */
export function generalImageBindingMatches(
  binding: GeneralImageSourceBinding,
  current: Readonly<{ id: string; revision: number }> | null,
  generation: number,
): boolean {
  return current !== null
    && current.id === binding.documentId
    && current.revision === binding.revision
    && generation === binding.generation;
}

/** Abort is an absolute revocation fence for capture and publication. */
export function generalImageSignalIsLive(signal: AbortSignal): boolean {
  return signal.aborted === false;
}
