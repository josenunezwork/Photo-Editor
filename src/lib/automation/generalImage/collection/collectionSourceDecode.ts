import { decodeBlobToImageData } from '@/lib/export/encode';
import { type Rgba8Pixels } from '@/lib/export/pngWriter';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';

export const COLLECTION_DECODE_REVISION = 'general-image-raster-decode-v1';
export type CollectionSourceFailure = 'type' | 'file-size' | 'dimensions' | 'unsupported-alpha' | 'decode';
export class CollectionSourceError extends Error {
  constructor(readonly reason: CollectionSourceFailure) { super(reason); this.name = 'CollectionSourceError'; }
}
export interface CollectionSourceCurrentness { readonly signal?: AbortSignal; readonly isCurrent: () => boolean }
export function assertCollectionSourceCurrent(options: CollectionSourceCurrentness): void {
  if (options.signal?.aborted || !options.isCurrent()) throw new DOMException('Image preparation cancelled.', 'AbortError');
}
function opaqueStillWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 20 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF' || String.fromCharCode(...bytes.subarray(8, 12)) !== 'WEBP') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 !== bytes.length) return false;
  let image = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) return false;
    const type = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8; const end = start + length;
    if (end > bytes.length || end + (length & 1) > bytes.length) return false;
    if (type === 'ANIM' || type === 'ANMF' || type === 'ALPH') return false;
    if (type === 'VP8X' && (length !== 10 || (bytes[start]! & 0x12) !== 0)) return false;
    if (type === 'VP8L') { if (length < 5 || (bytes[start + 4]! & 0x10) !== 0) return false; image = true; }
    if (type === 'VP8 ') image = true;
    offset = end + (length & 1);
  }
  return image;
}


/** Uses the cohort's reviewed straight-alpha path without retaining decoded pixels. */
export async function decodeCollectionSource(file: Blob, options: CollectionSourceCurrentness): Promise<Rgba8Pixels> {
  assertCollectionSourceCurrent(options);
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new CollectionSourceError('type');
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > 32 * 1024 * 1024) throw new CollectionSourceError('file-size');
  const dimensions = await probeAiExampleEncodedDimensions(file, file.type);
  assertCollectionSourceCurrent(options);
  if (dimensions.width * dimensions.height > 2_000_000) throw new CollectionSourceError('dimensions');
  const bytes = new Uint8Array(await file.arrayBuffer());
  assertCollectionSourceCurrent(options);
  let pixels: Rgba8Pixels;
  if (file.type === 'image/png') {
    if (!canDecodePngWithoutColorConversion(bytes)) throw new CollectionSourceError('unsupported-alpha');
    pixels = await decodePngPixels(bytes);
    assertCollectionSourceCurrent(options);
  } else {
    if (file.type === 'image/webp' && !opaqueStillWebp(bytes)) throw new CollectionSourceError('unsupported-alpha');
    const decoded = await decodeBlobToImageData(file);
    assertCollectionSourceCurrent(options);
    pixels = { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
    for (let index = 3; index < pixels.data.length; index += 4) if (pixels.data[index] !== 255) throw new CollectionSourceError('unsupported-alpha');
  }
  if (!Number.isSafeInteger(pixels.width) || !Number.isSafeInteger(pixels.height) || pixels.width < 1 || pixels.height < 1 || pixels.width * pixels.height > 2_000_000 || pixels.data.length !== pixels.width * pixels.height * 4) throw new CollectionSourceError('dimensions');
  return pixels;
}
