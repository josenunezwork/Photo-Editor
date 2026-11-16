import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImagePixels } from './types';

/** Matches existing method-trial source witnesses: SHA-256 of decoded straight RGBA bytes. */
export function digestGeneralImagePixelBytes(bytes: Uint8Array): Promise<string> {
  if (bytes.length === 0 || bytes.length % 4 !== 0 || bytes.length > GENERAL_IMAGE_LIMITS.maxPixels * 4) throw new Error('Invalid image pixels.');
  return sha256Bytes(bytes);
}
export async function digestGeneralImagePixels(pixels: GeneralImagePixels): Promise<string> {
  if (typeof window !== 'undefined') {
    const { canPreparePixelsInWorker, preparePixelsInWorker } = await import('./pixelPreparationClient');
    if (canPreparePixelsInWorker()) return preparePixelsInWorker({ kind: 'digest', pixels });
  }
  const bytes = decodeGeneralImagePixels(pixels);
  if (bytes === null) throw new Error('Invalid image pixels.');
  return digestGeneralImagePixelBytes(bytes);
}
