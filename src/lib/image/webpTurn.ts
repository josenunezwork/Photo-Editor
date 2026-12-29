/**
 * Where a WebP says it is stored turned: the one place that reads it. Small, because the workers that make looks carry it
 * (`decodeBlobToSrgbBitmap`); the decoder with the photo's profile is in `turnedWebp.ts`.
 */
import { readExifOrientation } from './fastHeaderProbe';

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
      const orientation = readExifOrientation(block, 0, block.length);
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
      return readExifOrientation(block, 0, block.length) ?? 1;
    }
    at += 8 + size + (size % 2);
  }
  return 1;
}

/** The stored picture as a file no browser turns: another name for the Exif part hides it from one that would. */
export function webpWithoutTurn(file: Blob, { start }: { readonly start: number }): Blob {
  return new Blob([file.slice(0, start), 'NONE', file.slice(start + 4)], { type: 'image/webp' });
}

/** What Exif orientation 2 to 8 does to a stored picture, as the first four numbers of a canvas transform. */
const TURNS = [[-1, 0, 0, 1], [-1, 0, 0, -1], [1, 0, 0, -1], [0, 1, 1, 0], [0, 1, -1, 0], [0, -1, -1, 0], [0, -1, 1, 0]] as const;

/** `file` itself, or the upright sRGB pixels of a WebP stored turned; the browser converts its profile. */
export async function uprightWebpSource(file: Blob): Promise<Blob | ImageData> {
  let head: Uint8Array;
  // A file that cannot be read is refused by the decoder, in its own words.
  try { head = new Uint8Array(await file.slice(12, 21).arrayBuffer()); } catch { return file; }
  // Only a WebP with parts and its Exif flag can be turned.
  const turn = letters(head, 0) === 'VP8X' && head[8]! & 8 ? await webpTurn(file) : null;
  if (!turn) return file;
  const bitmap = await createImageBitmap(webpWithoutTurn(file, turn), { colorSpaceConversion: 'default', premultiplyAlpha: 'none' });
  try {
    const { width, height } = bitmap, [right, down] = turn.orientation < 5 ? [width, height] : [height, width];
    const context = new OffscreenCanvas(right, down).getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    if (!context) throw new Error('An sRGB decode surface is unavailable in this browser.');
    // A decode readback, pixel for pixel: whole quarter turns and mirrors resample nothing.
    const [a, b, c, d] = TURNS[turn.orientation - 2]!;
    context.setTransform(a, b, c, d, a + c < 0 ? right : 0, b + d < 0 ? down : 0);
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, right, down);
  } finally { bitmap.close(); }
}
