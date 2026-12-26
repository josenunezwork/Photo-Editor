import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { DeepDecodedPixels } from '@/lib/image/decodeWorkerClient';

/**
 * Packs IEEE-754 binary16 RGBA pixels (4 × uint16 per pixel) as an RGBA8 PixelBuffer twice as wide,
 * matching the layout used by `sessionRecovery.ts` so the existing CAS codec compresses and verifies it unchanged.
 * Reuses the backing `ArrayBuffer` without copying when `half.data` owns the whole buffer.
 */
export function packDeepHalfPixelsAsRgba8(half: {
  readonly width: number;
  readonly height: number;
  readonly data: Uint16Array;
}): PixelBuffer {
  const expectedLength = half.width * half.height * 4;
  if (half.data.length !== expectedLength) {
    throw new Error(`Deep pixel buffer size does not match ${half.width}×${half.height}.`);
  }
  const ownsBuffer = half.data.byteOffset === 0 && half.data.byteLength === half.data.buffer.byteLength;
  const bytes = ownsBuffer
    ? new Uint8Array(half.data.buffer)
    : new Uint8Array(half.data.buffer, half.data.byteOffset, half.data.byteLength).slice();
  return { width: half.width * 2, height: half.height, data: bytes };
}

/** Unpacks a double-width RGBA8 CAS buffer back into aligned binary16 linear RGBA pixels for the compositor. */
export function unpackDeepHalfPixelsFromRgba8(
  buffer: PixelBuffer,
  expectedWidth: number,
  expectedHeight: number,
): DeepDecodedPixels | null {
  const expectedBytes = expectedWidth * expectedHeight * 8;
  if (buffer.width !== expectedWidth * 2 || buffer.height !== expectedHeight || buffer.data.byteLength !== expectedBytes) {
    return null;
  }
  const aligned = new ArrayBuffer(expectedBytes);
  new Uint8Array(aligned).set(buffer.data);
  return {
    format: 'rgba16f-linear',
    width: expectedWidth,
    height: expectedHeight,
    data: new Uint16Array(aligned),
  };
}
