/**
 * A WebP whose Exif block says it is stored turned. Chromium and Firefox show such a file as it is stored, so it goes the
 * way of the files no browser reads (`foreignImageFormat.ts`): decoded here, turned, and handed on with its profile.
 */
import { extractWebpProfile } from './colorProfile';
import { turnPixelsUpright } from './turnPixelsUpright';
import { webpTurn, webpWithoutTurn } from './webpTurn';

/** Null as well for a profile too large to be one: the photo then opens as sRGB, like any other WebP. */
function profileOf(bytes: Uint8Array): Uint8Array | null {
  try { return extractWebpProfile(bytes)?.data ?? null; } catch { return null; }
}

/** The photo upright, straight alpha, its pixels still in the space of its profile. */
export async function decodeTurnedWebp(bytes: Uint8Array): Promise<{ width: number; height: number; data: Uint8Array; iccProfile: Uint8Array | null }> {
  const file = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/webp' }), turn = await webpTurn(file);
  const bitmap = await createImageBitmap(turn ? webpWithoutTurn(file, turn) : file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  let stored: { width: number; height: number; data: Uint8Array };
  try {
    const { readSrgbExportBitmapPixels } = await import('./readSrgbExportBitmapPixels');
    stored = readSrgbExportBitmapPixels(bitmap);
  } finally {
    bitmap.close();
  }
  return { ...turnPixelsUpright(stored.data, stored.width, stored.height, turn?.orientation ?? 1), iccProfile: profileOf(bytes) };
}
