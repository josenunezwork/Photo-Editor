import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { PixelBuffer } from './exportFormats';
import { DEFAULT_EXPORT_DPI, normalizeImageDpi, pixelsPerMeterFromDpi } from './resolution';

const BITMAP_FILE_HEADER_BYTES = 14;
const BITMAP_INFO_HEADER_BYTES = 40;
const PIXEL_ARRAY_OFFSET = BITMAP_FILE_HEADER_BYTES + BITMAP_INFO_HEADER_BYTES;
const BITS_PER_PIXEL = 24;
const BI_RGB = 0;

export interface EncodeBmpOptions {
  /** Authoring density in dots per inch. Defaults to 72. */
  resolution?: number;
}

/**
 * Encode an RGBA8 pixel buffer as a Windows BMP with BITMAPFILEHEADER and the
 * 40-byte BITMAPINFOHEADER. The pixel array uses 24-bit BI_RGB rather than a
 * 32-bit alpha variant because alpha handling remains inconsistent across BMP
 * readers. Callers must therefore provide pixels already flattened onto the
 * selected export matte. Rows are emitted bottom-up in BGR order and padded to
 * a four-byte boundary, as required by the BMP raster layout.
 *
 * `biXPelsPerMeter`/`biYPelsPerMeter` carry the requested density; the default
 * reproduces the 2835 px/m (72 dpi) value earlier revisions hardcoded.
 */
export function encodeBmp(pixels: PixelBuffer, options: EncodeBmpOptions = {}): Uint8Array {
  const expectedLength = checkedRgba8BufferByteLength(pixels.width, pixels.height, 'BMP image');

  if (pixels.data.byteLength !== expectedLength) {
    throw new Error('Pixel buffer size does not match BMP dimensions.');
  }

  const pixelsPerMeter = pixelsPerMeterFromDpi(normalizeImageDpi(options.resolution) ?? DEFAULT_EXPORT_DPI);
  const unpaddedRowBytes = pixels.width * 3;
  const rowStride = Math.ceil(unpaddedRowBytes / 4) * 4;
  const pixelArrayBytes = rowStride * pixels.height;
  const fileBytes = PIXEL_ARRAY_OFFSET + pixelArrayBytes;
  const buffer = new ArrayBuffer(fileBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // BITMAPFILEHEADER (14 bytes).
  bytes[0] = 0x42; // B
  bytes[1] = 0x4d; // M
  view.setUint32(2, fileBytes, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, 0, true);
  view.setUint32(10, PIXEL_ARRAY_OFFSET, true);

  // BITMAPINFOHEADER (40 bytes).
  view.setUint32(14, BITMAP_INFO_HEADER_BYTES, true);
  view.setInt32(18, pixels.width, true);
  view.setInt32(22, pixels.height, true); // Positive height declares bottom-up rows.
  view.setUint16(26, 1, true); // Color planes.
  view.setUint16(28, BITS_PER_PIXEL, true);
  view.setUint32(30, BI_RGB, true);
  view.setUint32(34, pixelArrayBytes, true);
  view.setInt32(38, pixelsPerMeter, true);
  view.setInt32(42, pixelsPerMeter, true);
  view.setUint32(46, 0, true);
  view.setUint32(50, 0, true);

  for (let outputRow = 0; outputRow < pixels.height; outputRow += 1) {
    const sourceRow = pixels.height - outputRow - 1;
    const sourceOffset = sourceRow * pixels.width * 4;
    const outputOffset = PIXEL_ARRAY_OFFSET + outputRow * rowStride;

    for (let x = 0; x < pixels.width; x += 1) {
      const sourcePixel = sourceOffset + x * 4;
      const outputPixel = outputOffset + x * 3;
      bytes[outputPixel] = pixels.data[sourcePixel + 2] ?? 0;
      bytes[outputPixel + 1] = pixels.data[sourcePixel + 1] ?? 0;
      bytes[outputPixel + 2] = pixels.data[sourcePixel] ?? 0;
    }
  }

  return bytes;
}
