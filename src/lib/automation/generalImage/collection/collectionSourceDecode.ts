import { opaqueStillWebp } from '@/lib/automation/generalImage/rasterPreparation';
import { decodeBlobToImageData } from '@/lib/export/exportFormats';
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
/** Decodes straight alpha without colour conversion and without retaining decoded pixels. */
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
