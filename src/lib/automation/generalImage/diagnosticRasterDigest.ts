import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from './pixels';
import type { GeneralImagePixels } from './types';

/** Encodes the dimensions and opaque straight RGBA bytes used by diagnostic raster digests. */
export async function digestDiagnosticRaster(pixels: GeneralImagePixels, maxCropEdge: number, domain: string): Promise<string> {
  if (!Number.isSafeInteger(pixels.width) || !Number.isSafeInteger(pixels.height)
    || pixels.width < 1 || pixels.height < 1 || pixels.width > maxCropEdge || pixels.height > maxCropEdge) {
    throw new Error('Invalid diagnostic raster dimensions.');
  }
  const bytes = decodeGeneralImagePixels(pixels);
  if (!bytes) throw new Error('Invalid diagnostic raster pixels.');
  try {
    for (let index = 3; index < bytes.length; index += 4) {
      if (bytes[index] !== 255) throw new Error('Diagnostic rasters must be opaque.');
    }
    const encoder = new TextEncoder();
    const width = encoder.encode(pixels.width.toString());
    const height = encoder.encode(pixels.height.toString());
    const payload = new Uint8Array(width.length + height.length + 2 + bytes.length);
    payload.set(width);
    payload[width.length] = 0x78;
    payload.set(height, width.length + 1);
    payload[width.length + height.length + 1] = 0x0a;
    payload.set(bytes, width.length + height.length + 2);
    try {
      return await sha256Bytes(payload, { domain });
    } finally {
      payload.fill(0);
    }
  } finally {
    bytes.fill(0);
  }
}
