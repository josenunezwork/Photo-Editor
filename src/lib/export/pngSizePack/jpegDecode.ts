import decode from 'jpeg-js/lib/decoder.js';
import { dimensions, LIMITS } from './contract';

/** Separate from retained results and planFit scratch; includes the decoder's own input copy. */
export const JPEG_ALLOCATION = {
  decoderBytes: 256 * 1024 ** 2,
  encodedCopies: 2,
  decodedBytes: 4 * LIMITS.sourcePixels,
} as const;

export function jpegReservation(encodedBytes: number, source: { width: number; height: number }): number {
  dimensions(source.width, source.height, 'source');
  if (!Number.isSafeInteger(encodedBytes) || encodedBytes < 12 || encodedBytes > LIMITS.sourceBytes) throw new Error('source-bytes-limit');
  return JPEG_ALLOCATION.decoderBytes + JPEG_ALLOCATION.encodedCopies * encodedBytes + 4 * source.width * source.height;
}

/** Only the worker can enter the synchronous decoder; Stop terminates its entire realm. */
export function decodeJpeg(bytes: Uint8Array, source: { width: number; height: number }) {
  const WorkerScope = (globalThis as typeof globalThis & { WorkerGlobalScope?: new () => object }).WorkerGlobalScope;
  if (!WorkerScope || !(self instanceof WorkerScope)) throw new Error('jpeg-worker-required');
  jpegReservation(bytes.length, source);
  try {
    return decode(bytes, {
      useTArray: true, formatAsRGBA: true, tolerantDecoding: false,
      maxResolutionInMP: LIMITS.sourcePixels / 1e6,
      maxMemoryUsageInMB: JPEG_ALLOCATION.decoderBytes / 1024 ** 2,
    });
  } catch (error) {
    if (error instanceof RangeError || (error instanceof Error && /maxMemoryUsageInMB|allocate enough memory/u.test(error.message))) {
      throw new Error('jpeg-memory-limit');
    }
    throw new Error('jpeg-invalid-data');
  }
}
