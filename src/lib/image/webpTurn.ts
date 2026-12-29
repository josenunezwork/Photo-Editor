/**
 * Where a WebP says it is stored turned: the one place that reads it. Small, because the workers that make looks carry it
 * (`decodeBlobToSrgbBitmap`); the decoder with the photo's profile is in `turnedWebp.ts`.
 */
import { readExifOrientation } from './jpegXmpOrientation';

const letters = (bytes: Uint8Array, at: number, length = 4) => String.fromCharCode(...bytes.subarray(at, at + length));

/** Where the file's Exif block lies, and the orientation 2 to 8 it asks for. Null when the photo is stored upright. Reads part headers only. */
export async function webpTurn(file: Blob): Promise<{ orientation: number; start: number } | null> {
  const read = async (from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  for (let at = 12; at + 8 <= file.size;) {
    const head = await read(at, at + 9);
    // Only a WebP with parts and its Exif flag can be turned.
    if (at === 12 && !(letters(head, 0) === 'VP8X' && head[8]! & 8)) return null;
    const size = new DataView(head.buffer).getUint32(4, true);
    if (letters(head, 0) === 'EXIF') {
      const block = await read(at + 8, at + 8 + size);
      const orientation = readExifOrientation(block, 0, block.length);
      return orientation !== null && orientation > 1 ? { orientation, start: at } : null;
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

/** `file` itself, or the upright sRGB pixels of a WebP stored turned; the browser converts its profile. */
export async function uprightWebpSource(file: Blob): Promise<Blob | ImageData> {
  // A file that cannot be read is refused by the decoder, in its own words.
  const turn = await webpTurn(file).catch(() => null);
  if (!turn) return file;
  const bitmap = await createImageBitmap(webpWithoutTurn(file, turn));
  try {
    const { width, height } = bitmap, { orientation } = turn, swapped = orientation > 4, [right, down] = swapped ? [height, width] : [width, height];
    const context = new OffscreenCanvas(right, down).getContext('2d', { colorSpace: 'srgb' })!;
    // A decode readback, pixel for pixel: whole quarter turns and mirrors resample nothing.
    // Mirrored left to right: 2, 3, 6, 7; top to bottom: 3, 4, 7, 8; sides swapped: 5 to 8.
    if (orientation % 4 > 1) context.transform(-1, 0, 0, 1, right, 0);
    if ((orientation - 1) % 4 > 1) context.transform(1, 0, 0, -1, 0, down);
    if (swapped) context.transform(0, 1, 1, 0, 0, 0);
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, right, down);
  } finally { bitmap.close(); }
}
