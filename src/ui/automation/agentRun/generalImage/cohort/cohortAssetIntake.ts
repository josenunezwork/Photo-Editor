import { encodeCenteredRasterThumbnailPng, opaqueStillWebp } from '@/lib/automation/generalImage/rasterPreparation';
import { GENERAL_IMAGE_COHORT_LIMITS } from '@/lib/automation/generalImage/cohortTypes';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { decodeBlobToImageData, uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png, type Rgba8Pixels } from '@/lib/export/pngWriter';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';

const MAX_FILE_BYTES = 32 * 1024 * 1024;

export interface CohortPreparedSource {
  readonly itemId: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly sourcePixelDigest: string;
  readonly sourcePng: Blob;
  readonly thumbnail: Blob;
}
export type CohortIntakeFailure = 'count' | 'type' | 'file-size' | 'dimensions' | 'total-pixels' | 'unsupported-alpha' | 'decode' | 'duplicate';
export class CohortIntakeError extends Error {
  constructor(readonly reason: CohortIntakeFailure, readonly fileName: string | null = null) {
    super('Image set input could not be prepared.');
    this.name = 'CohortIntakeError';
  }
}

function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Image preparation cancelled.', 'AbortError');
}
function pngBlob(data: Uint8Array): Blob { return new Blob([uint8ArrayToArrayBuffer(data)], { type: 'image/png' }); }
function thumbnail(pixels: Rgba8Pixels): Blob { return pngBlob(encodeCenteredRasterThumbnailPng(pixels)); }

/** Reads and releases each full pixel buffer before processing the next selected file. */
export async function preflightCohortFiles(files: readonly File[], options: Readonly<{ signal?: AbortSignal }> = {}): Promise<readonly CohortPreparedSource[]> {
  const inputFiles = [...files];
  if (inputFiles.length < 1 || inputFiles.length > GENERAL_IMAGE_COHORT_LIMITS.maxItems) throw new CohortIntakeError('count');
  const prepared: CohortPreparedSource[] = [];
  const seen = new Set<string>();
  let totalPixels = 0;
  for (const file of inputFiles) {
    abortIfNeeded(options.signal);
    const name = file.name.slice(0, 240);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new CohortIntakeError('type', name);
    if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_FILE_BYTES) throw new CohortIntakeError('file-size', name);
    try {
      const dimensions = await probeAiExampleEncodedDimensions(file, file.type);
      abortIfNeeded(options.signal);
      if (dimensions.width * dimensions.height > GENERAL_IMAGE_COHORT_LIMITS.maxPixelsPerItem) throw new CohortIntakeError('dimensions', name);
      const bytes = new Uint8Array(await file.arrayBuffer());
      abortIfNeeded(options.signal);
      let pixels: Rgba8Pixels;
      if (file.type === 'image/png') {
        if (!canDecodePngWithoutColorConversion(bytes)) throw new CohortIntakeError('unsupported-alpha', name);
        pixels = await decodePngPixels(bytes);
      } else {
        if (file.type === 'image/webp' && !opaqueStillWebp(bytes)) throw new CohortIntakeError('unsupported-alpha', name);
        const decoded = await decodeBlobToImageData(file);
        pixels = { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
        for (let index = 3; index < pixels.data.length; index += 4) if (pixels.data[index] !== 255) throw new CohortIntakeError('unsupported-alpha', name);
      }
      abortIfNeeded(options.signal);
      const count = pixels.width * pixels.height;
      if (!Number.isSafeInteger(count) || pixels.width < 1 || pixels.height < 1 || count > GENERAL_IMAGE_COHORT_LIMITS.maxPixelsPerItem) throw new CohortIntakeError('dimensions', name);
      totalPixels += count;
      if (totalPixels > GENERAL_IMAGE_COHORT_LIMITS.maxTotalPixels) throw new CohortIntakeError('total-pixels', name);
      const sourcePixelDigest = await digestGeneralImagePixelBytes(pixels.data);
      abortIfNeeded(options.signal);
      if (seen.has(sourcePixelDigest)) throw new CohortIntakeError('duplicate', name);
      seen.add(sourcePixelDigest);
      prepared.push({ itemId: `item-${crypto.randomUUID()}`, name, width: pixels.width, height: pixels.height, sourcePixelDigest,
        sourcePng: pngBlob(encodeRgba8Png(pixels)), thumbnail: thumbnail(pixels) });
    } catch (error) {
      if (error instanceof CohortIntakeError || error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new CohortIntakeError('decode', name);
    }
  }
  return Object.freeze(prepared);
}
