import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { DeepDecodedPixels } from '@/lib/image/decodeWorkerClient';
import { validRecoveryResourceDimensions } from '@/lib/platform/recoveryResourceHash';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';

import { MAX_PROJECT_SNAPSHOT_RECORD_BYTES } from './projectSnapshotLimits';

/** The document as its 8-bit pixels show it. */
export function eightBitDocument({ bitDepth: _bitDepth, ...document }: Document): Document {
  return document;
}

/**
 * What the 16-bit copies of the pixel layers add to a version whose other content takes `otherBytes`. Null when they do
 * not all fit: the photo is then stored whole in 8 bits, never refused for its 16-bit copies.
 */
export function deepCopiesBytes(layers: readonly Layer[], otherBytes: number): number | null {
  let bytes = 0;
  for (const layer of layers) {
    if (layer.type !== 'raster') continue;
    const { w, h } = layerSourceSize(layer);
    if (!validRecoveryResourceDimensions(w * 2, h)) return null;
    bytes += w * h * 8;
  }
  return otherBytes + bytes <= MAX_PROJECT_SNAPSHOT_RECORD_BYTES ? bytes : null;
}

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

/**
 * Unpacks a double-width RGBA8 CAS buffer back into binary16 linear RGBA pixels for the compositor. The result reads the
 * same memory whenever that lies on an even address, as every decoded picture does.
 */
export function unpackDeepHalfPixelsFromRgba8(
  buffer: PixelBuffer,
  expectedWidth: number,
  expectedHeight: number,
): DeepDecodedPixels | null {
  const expectedBytes = expectedWidth * expectedHeight * 8;
  if (buffer.width !== expectedWidth * 2 || buffer.height !== expectedHeight || buffer.data.byteLength !== expectedBytes) {
    return null;
  }
  const { data } = buffer.data.byteOffset % 2 === 0 ? buffer : { data: buffer.data.slice() };
  return {
    format: 'rgba16f-linear',
    width: expectedWidth,
    height: expectedHeight,
    data: new Uint16Array(data.buffer, data.byteOffset, expectedBytes / 2),
  };
}
