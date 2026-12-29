/**
 * A WebP whose Exif block says it is stored turned. Chromium and Firefox show such a file as it is stored, so it goes the
 * way of the files no browser reads (`foreignImageFormat.ts`): decoded here, turned, and handed on with its profile.
 */
import { extractWebpProfile } from './colorProfile';
import { readExifOrientation } from './jpegXmpOrientation';
import { turnPixelsUpright } from './turnPixelsUpright';

/** Larger than any Exif block; a longer one is damage. */
const MAX_EXIF_BYTES = 16 * 1024 * 1024;
const letters = (bytes: Uint8Array, at: number, length = 4) => String.fromCharCode(...bytes.subarray(at, at + length));

/** Where the file's Exif block lies, and the orientation 2 to 8 it asks for. Null when the photo is stored upright. Reads part headers only. */
export async function webpTurn(file: Blob): Promise<{ orientation: number; start: number; end: number } | null> {
  const read = async (from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  for (let at = 12; at + 8 <= file.size;) {
    const head = await read(at, at + 8);
    const size = new DataView(head.buffer).getUint32(4, true);
    if (letters(head, 0) === 'EXIF') {
      if (size > MAX_EXIF_BYTES) return null;
      const block = await read(at + 8, at + 8 + size);
      const tiff = letters(block, 0) === 'Exif' ? 6 : 0;
      const orientation = readExifOrientation(block, tiff, block.length);
      return orientation !== null && orientation > 1 ? { orientation, start: at, end: at + 8 + size } : null;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/** The same orientation from bytes at hand, 1 when stored upright: for the command line, whose readers do not wait. */
export function webpOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    if (letters(bytes, at) === 'EXIF') {
      if (size > MAX_EXIF_BYTES) return 1;
      const block = bytes.subarray(at + 8, at + 8 + size);
      return readExifOrientation(block, letters(block, 0) === 'Exif' ? 6 : 0, block.length) ?? 1;
    }
    at += 8 + size + (size % 2);
  }
  return 1;
}

/** Null as well for a profile too large to be one: the photo then opens as sRGB, like any other WebP. */
function profileOf(bytes: Uint8Array): Uint8Array | null {
  try { return extractWebpProfile(bytes)?.data ?? null; } catch { return null; }
}

/** The photo upright, straight alpha, its pixels still in the space of its profile. */
export async function decodeTurnedWebp(bytes: Uint8Array): Promise<{ width: number; height: number; data: Uint8Array; iccProfile: Uint8Array | null }> {
  const source = bytes as Uint8Array<ArrayBuffer>;
  const turn = await webpTurn(new Blob([source]));
  // Another name for the Exif part hides it from a browser that would turn the photo itself.
  const plain = turn ? [source.subarray(0, turn.start), new TextEncoder().encode('NONE'), source.subarray(turn.start + 4)] : [source];
  const bitmap = await createImageBitmap(new Blob(plain, { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  let stored: { width: number; height: number; data: Uint8Array };
  try {
    const { readSrgbExportBitmapPixels } = await import('./readSrgbExportBitmapPixels');
    stored = readSrgbExportBitmapPixels(bitmap);
  } finally {
    bitmap.close();
  }
  return { ...turnPixelsUpright(stored.data, stored.width, stored.height, turn?.orientation ?? 1), iccProfile: profileOf(bytes) };
}
