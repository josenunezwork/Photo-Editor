import { describe, expect, it } from 'vitest';

import { encodePixelsToBlob, type PixelBuffer } from './exportFormats';
import { encodeBmp } from './bmp';

interface ParsedBmp {
  bitsPerPixel: number;
  compression: number;
  fileBytes: number;
  height: number;
  imageBytes: number;
  pixelOffset: number;
  rowStride: number;
  width: number;
}

function parseBmp(bytes: Uint8Array): ParsedBmp {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getInt32(18, true);
  const height = view.getInt32(22, true);

  return {
    bitsPerPixel: view.getUint16(28, true),
    compression: view.getUint32(30, true),
    fileBytes: view.getUint32(2, true),
    height,
    imageBytes: view.getUint32(34, true),
    pixelOffset: view.getUint32(10, true),
    rowStride: Math.ceil((width * 3) / 4) * 4,
    width,
  };
}

function makePixels(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number, number]): PixelBuffer {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(fill(x, y), (y * width + x) * 4);
    }
  }

  return { width, height, data };
}

function decodeBmpToOpaqueRgba(bytes: Uint8Array): PixelBuffer {
  const parsed = parseBmp(bytes);
  const data = new Uint8Array(parsed.width * parsed.height * 4);

  for (let outputRow = 0; outputRow < parsed.height; outputRow += 1) {
    const sourceRow = parsed.height - outputRow - 1;
    const sourceOffset = parsed.pixelOffset + sourceRow * parsed.rowStride;

    for (let x = 0; x < parsed.width; x += 1) {
      const sourcePixel = sourceOffset + x * 3;
      const outputPixel = (outputRow * parsed.width + x) * 4;
      data[outputPixel] = bytes[sourcePixel + 2] ?? 0;
      data[outputPixel + 1] = bytes[sourcePixel + 1] ?? 0;
      data[outputPixel + 2] = bytes[sourcePixel] ?? 0;
      data[outputPixel + 3] = 255;
    }
  }

  return { width: parsed.width, height: parsed.height, data };
}

describe('encodeBmp', () => {
  it('emits BITMAPFILEHEADER and 24-bit BI_RGB BITMAPINFOHEADER fields', () => {
    const bytes = encodeBmp(makePixels(4, 3, () => [10, 20, 30, 255]));
    const parsed = parseBmp(bytes);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    expect(Array.from(bytes.subarray(0, 2))).toEqual([0x42, 0x4d]);
    expect(parsed).toEqual({
      bitsPerPixel: 24,
      compression: 0,
      fileBytes: bytes.byteLength,
      height: 3,
      imageBytes: 36,
      pixelOffset: 54,
      rowStride: 12,
      width: 4,
    });
    expect(view.getUint32(14, true)).toBe(40);
    expect(view.getUint16(26, true)).toBe(1);
    // Without a caller density the header still spells out 72 dpi.
    expect(view.getInt32(38, true)).toBe(2_835);
    expect(view.getInt32(42, true)).toBe(2_835);
  });

  it('writes the requested density as real pels-per-meter', () => {
    const pelsPerMeter = (bytes: Uint8Array) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return [view.getInt32(38, true), view.getInt32(42, true)];
    };
    const pixels = makePixels(2, 2, () => [10, 20, 30, 255]);

    // 300 dpi / 0.0254 m and 96 dpi / 0.0254 m, rounded to whole pixels.
    expect(pelsPerMeter(encodeBmp(pixels, { resolution: 300 }))).toEqual([11_811, 11_811]);
    expect(pelsPerMeter(encodeBmp(pixels, { resolution: 96 }))).toEqual([3_780, 3_780]);

    // An unusable density falls back to the documented default.
    expect(pelsPerMeter(encodeBmp(pixels, { resolution: 0 }))).toEqual([2_835, 2_835]);
    expect(pelsPerMeter(encodeBmp(pixels, { resolution: Number.POSITIVE_INFINITY }))).toEqual([2_835, 2_835]);
  });

  it.each([
    { width: 1, padding: 1 },
    { width: 2, padding: 2 },
    { width: 3, padding: 3 },
  ])('pads width $width rows with $padding bytes to a four-byte boundary', ({ padding, width }) => {
    const bytes = encodeBmp(makePixels(width, 2, (x, y) => [10 + x, 20 + y, 30 + x + y, 255]));
    const parsed = parseBmp(bytes);

    expect(parsed.rowStride).toBe(width * 3 + padding);
    expect(parsed.imageBytes).toBe(parsed.rowStride * 2);
    expect(bytes.byteLength).toBe(54 + parsed.imageBytes);

    for (let row = 0; row < 2; row += 1) {
      const paddingStart = parsed.pixelOffset + row * parsed.rowStride + width * 3;
      expect(Array.from(bytes.subarray(paddingStart, paddingStart + padding))).toEqual(new Array<number>(padding).fill(0));
    }
  });

  it('writes BGR pixels in bottom-up row order and round-trips to opaque RGBA', () => {
    const pixels = makePixels(2, 2, (x, y) => [10 + x * 50, 20 + y * 70, 30 + x + y, 255]);
    const bytes = encodeBmp(pixels);
    const parsed = parseBmp(bytes);

    expect(Array.from(bytes.subarray(parsed.pixelOffset, parsed.pixelOffset + 3))).toEqual([31, 90, 10]);
    expect(decodeBmpToOpaqueRgba(bytes)).toEqual(pixels);
  });

  it('rejects a pixel buffer whose length does not match its dimensions', () => {
    expect(() => encodeBmp({ width: 2, height: 2, data: new Uint8Array(8) })).toThrow(/does not match/i);
  });

  it('blends translucent pixels with the requested matte in linear light through the export encoder', async () => {
    const blob = await encodePixelsToBlob(
      makePixels(1, 1, () => [200, 100, 50, 128]),
      { format: 'bmp', matte: [20, 40, 60] },
    );
    const decoded = decodeBmpToOpaqueRgba(new Uint8Array(await blob.arrayBuffer()));

    expect(blob.type).toBe('image/bmp');
    expect(Array.from(decoded.data)).toEqual([147, 77, 55, 255]);
  });
});
