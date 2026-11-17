import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImagePixels } from './types';

const digestByBase64 = new Map<string, Readonly<{ width: number; height: number; sha256: string }>>();
const DIGEST_CACHE_LIMIT = 8;

export function seedGeneralImagePixelDigest(pixels: GeneralImagePixels, sha256: string): void {
  if (!/^[a-f0-9]{64}$/.test(sha256)) return;
  digestByBase64.set(pixels.rgbaBase64, { width: pixels.width, height: pixels.height, sha256 });
  while (digestByBase64.size > DIGEST_CACHE_LIMIT) {
    digestByBase64.delete(digestByBase64.keys().next().value!);
  }
}

/** Matches existing method-trial source witnesses: SHA-256 of decoded straight RGBA bytes. */
export function digestGeneralImagePixelBytes(bytes: Uint8Array): Promise<string> {
  if (bytes.length === 0 || bytes.length % 4 !== 0 || bytes.length > GENERAL_IMAGE_LIMITS.maxPixels * 4) throw new Error('Invalid image pixels.');
  return sha256Bytes(bytes);
}
export async function digestGeneralImagePixels(pixels: GeneralImagePixels): Promise<string> {
  const cached = digestByBase64.get(pixels.rgbaBase64);
  if (cached && cached.width === pixels.width && cached.height === pixels.height) {
    return cached.sha256;
  }
  if (typeof window !== 'undefined') {
    const { canPreparePixelsInWorker, preparePixelsInWorker } = await import('./pixelPreparationClient');
    if (canPreparePixelsInWorker()) {
      const snapshot = { width: pixels.width, height: pixels.height, rgbaBase64: pixels.rgbaBase64 };
      const sha256 = await preparePixelsInWorker({ kind: 'digest', pixels: snapshot });
      seedGeneralImagePixelDigest(snapshot, sha256);
      return sha256;
    }
  }
  const bytes = decodeGeneralImagePixels(pixels);
  if (bytes === null) throw new Error('Invalid image pixels.');
  const sha256 = await digestGeneralImagePixelBytes(bytes);
  seedGeneralImagePixelDigest(pixels, sha256);
  return sha256;
}
