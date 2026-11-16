import { generalImageBase64Alphabet } from '@/lib/automation/generalImage/base64Shape';
import { GENERAL_IMAGE_LIMITS, type GeneralImagePixels, type GeneralImageSourceBinding } from '@/lib/automation/generalImage/types';

/** The general-image canvas boundary accepts only an exact, bounded RGBA8 frame. */
export function generalImagePixelsAreAdmissible(pixels: GeneralImagePixels): boolean {
  if (!Number.isSafeInteger(pixels.width) || !Number.isSafeInteger(pixels.height)
    || pixels.width < 1 || pixels.height < 1 || pixels.width * pixels.height > GENERAL_IMAGE_LIMITS.maxPixels) {
    return false;
  }
  const expectedBytes = pixels.width * pixels.height * 4;
  const paddedLength = Math.ceil(expectedBytes / 3) * 4;
  return pixels.rgbaBase64.length === paddedLength && generalImageBase64Alphabet(pixels.rgbaBase64);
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

function yieldSafetySlice(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise<void>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.onmessage = null;
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>(resolve => {
    setTimeout(resolve, 0);
  });
}

/** Chunked async sparse-overlay check so large whole-photo frames never block the main thread. */
export async function generalImageOverlayPixelsAreSparseAsync(
  rgba: Uint8Array,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) return false;
  if (rgba.length <= 262_144) return generalImageOverlayPixelsAreSparse(rgba);
  let sliceStart = performance.now();
  const chunkBytes = 1_048_576;
  for (let start = 0; start < rgba.length; start += chunkBytes) {
    const end = Math.min(rgba.length, start + chunkBytes);
    for (let offset = start; offset < end; offset += 4) {
      const alpha = rgba[offset + 3];
      if (alpha !== 0 && alpha !== 255) return false;
      if (alpha === 0 && (rgba[offset] !== 0 || rgba[offset + 1] !== 0 || rgba[offset + 2] !== 0)) return false;
    }
    if (end < rgba.length && performance.now() - sliceStart >= 6) {
      await yieldSafetySlice();
      if (signal?.aborted) return false;
      sliceStart = performance.now();
    }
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
