import { describe, expect, it } from 'vitest';

import { extractImageDensityFromBytes } from '@/lib/image/density';
import { decodePngPixels } from '@/lib/image/pngDecoder';

import { blobMatchesExportFormat, encodePixelsToBlob, type PixelBuffer } from './encode';
import { exportOutputDimensions, exportResizeDimensions } from './exportOptions';
import { MAX_WEBP_DIMENSION } from './resolution';
import { encodeWebpLossless } from './webpLossless';

function patternPixels(width: number, height: number, alpha = 255): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = (x * 37 + y * 17) & 255;
      data[i + 1] = (x * 13 + y * 53) & 255;
      data[i + 2] = (x * 71 + y * 29) & 255;
      data[i + 3] = alpha;
    }
  }
  return { width, height, data };
}

function parseWebpChunks(bytes: Uint8Array): Array<{ type: string; length: number; dataOffset: number }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  expect(decoder.decode(bytes.subarray(0, 4))).toBe('RIFF');
  expect(decoder.decode(bytes.subarray(8, 12))).toBe('WEBP');
  expect(view.getUint32(4, true) + 8).toBe(bytes.byteLength);
  const chunks: Array<{ type: string; length: number; dataOffset: number }> = [];
  let offset = 12;
  while (offset < bytes.byteLength) {
    const type = decoder.decode(bytes.subarray(offset, offset + 4));
    const length = view.getUint32(offset + 4, true);
    chunks.push({ type, length, dataOffset: offset + 8 });
    offset += 8 + length + (length % 2);
  }
  expect(offset).toBe(bytes.byteLength);
  return chunks;
}

describe('PNG, JPEG, and WebP export edge cases and defects', () => {
  it.fails('JPEG export treats NaN quality like default 92% (matching exportSummary) instead of propagating NaN', async () => {
    // Defect: src/lib/export/encoding.ts:238 computes `Math.min(1, Math.max(0, options.quality ?? 0.92))`.
    // When quality is NaN, `??` does not trigger and Math.min/max yields NaN, bypassing the >= 0.90
    // full-chroma encoder and passing NaN to canvas encoding (whereas summary.ts:43 defaults NaN to 92%).
    const defaultBlob = await encodePixelsToBlob(patternPixels(8, 8), { format: 'jpeg' });
    expect(await blobMatchesExportFormat(defaultBlob, 'jpeg')).toBe(true);

    const nanBlob = await encodePixelsToBlob(patternPixels(8, 8), { format: 'jpeg', quality: Number.NaN });
    expect(await blobMatchesExportFormat(nanBlob, 'jpeg')).toBe(true);
  });

  it('PNG export handles 1x1, 1x5, and 5x1 geometries, straight alpha, resizing, square padding, and 300 DPI', async () => {
    for (const [width, height] of [[1, 1], [1, 5], [5, 1]] as const) {
      const source = patternPixels(width, height, 1);
      const blob = await encodePixelsToBlob(source, { format: 'png', resolution: 300 });
      expect(await blobMatchesExportFormat(blob, 'png')).toBe(true);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      expect(extractImageDensityFromBytes(bytes)).toBe(300);
      const decoded = await decodePngPixels(bytes);
      expect(decoded.width).toBe(width);
      expect(decoded.height).toBe(height);
      expect(Array.from(decoded.data)).toEqual(Array.from(source.data));
    }

    const resizedBlob = await encodePixelsToBlob(patternPixels(10, 6), {
      format: 'png',
      resize: { mode: 'long-edge', value: 5 },
    });
    const resized = await decodePngPixels(new Uint8Array(await resizedBlob.arrayBuffer()));
    expect({ width: resized.width, height: resized.height }).toEqual({ width: 5, height: 3 });

    const squaredBlob = await encodePixelsToBlob(patternPixels(4, 2), {
      format: 'png',
      squareSize: 6,
      flattenAlpha: true,
      matte: [12, 34, 56],
    });
    const squared = await decodePngPixels(new Uint8Array(await squaredBlob.arrayBuffer()));
    expect({ width: squared.width, height: squared.height }).toEqual({ width: 6, height: 6 });
    // Top-left bar pixel must carry the opaque matte color.
    expect(Array.from(squared.data.subarray(0, 4))).toEqual([12, 34, 56, 255]);
  });

  it('JPEG high-quality export honors quality 0.9 vs 1.0, DPI tagging, and strip-all metadata policy', async () => {
    const source = patternPixels(32, 32, 128);
    const q90 = await encodePixelsToBlob(source, {
      format: 'jpeg',
      quality: 0.9,
      resolution: 300,
      metadata: { author: 'Photographer', copyright: '2026' },
      metadataPolicy: 'strip-all',
    });
    const q100 = await encodePixelsToBlob(source, {
      format: 'jpeg',
      quality: 1,
      resolution: 300,
    });
    expect(await blobMatchesExportFormat(q90, 'jpeg')).toBe(true);
    expect(await blobMatchesExportFormat(q100, 'jpeg')).toBe(true);
    expect(q100.size).toBeGreaterThanOrEqual(q90.size);

    const q90Bytes = new Uint8Array(await q90.arrayBuffer());
    expect(extractImageDensityFromBytes(q90Bytes)).toBe(300);
    // strip-all must omit the XMP copyright/author text from the finished file.
    const ascii = new TextDecoder('latin1').decode(q90Bytes);
    expect(ascii).not.toContain('Photographer');
  });

  it('lossless WebP export writes valid VP8X + ICCP + VP8L chunks for 1x1, thin, translucent, and >4096-pixel solid runs', async () => {
    const cases: Array<{ label: string; pixels: PixelBuffer; expectAlpha: boolean }> = [
      { label: '1x1 opaque', pixels: patternPixels(1, 1, 255), expectAlpha: false },
      { label: '1x1 translucent', pixels: patternPixels(1, 1, 128), expectAlpha: true },
      { label: '1x5 strip', pixels: patternPixels(1, 5, 255), expectAlpha: false },
      { label: '5x1 strip', pixels: patternPixels(5, 1, 255), expectAlpha: false },
      {
        label: '70x70 solid run (> MAX_COPY_LENGTH 4096)',
        pixels: {
          width: 70,
          height: 70,
          data: (() => {
            const buf = new Uint8Array(70 * 70 * 4);
            for (let i = 0; i < buf.length; i += 4) {
              buf[i] = 40;
              buf[i + 1] = 120;
              buf[i + 2] = 200;
              buf[i + 3] = 255;
            }
            return buf;
          })(),
        },
        expectAlpha: false,
      },
    ];

    for (const testCase of cases) {
      const blob = await encodePixelsToBlob(testCase.pixels, { format: 'webp', quality: 1 });
      expect(await blobMatchesExportFormat(blob, 'webp'), testCase.label).toBe(true);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const chunks = parseWebpChunks(bytes);
      expect(chunks.map((c) => c.type), testCase.label).toEqual(['VP8X', 'ICCP', 'VP8L']);
      const vp8x = chunks[0]!;
      const flags = bytes[vp8x.dataOffset]!;
      expect(Boolean(flags & 0x20), `${testCase.label} ICCP flag`).toBe(true);
      expect(Boolean(flags & 0x10), `${testCase.label} alpha flag`).toBe(testCase.expectAlpha);
      const encodedW = 1 + (bytes[vp8x.dataOffset + 4]! | (bytes[vp8x.dataOffset + 5]! << 8) | (bytes[vp8x.dataOffset + 6]! << 16));
      const encodedH = 1 + (bytes[vp8x.dataOffset + 7]! | (bytes[vp8x.dataOffset + 8]! << 8) | (bytes[vp8x.dataOffset + 9]! << 16));
      expect({ width: encodedW, height: encodedH }, testCase.label).toEqual({
        width: testCase.pixels.width,
        height: testCase.pixels.height,
      });
    }
  });

  it('refuses zero, negative, NaN, non-integer, and oversized export dimensions cleanly', async () => {
    expect(() => encodeWebpLossless({ width: MAX_WEBP_DIMENSION + 1, height: 1, data: new Uint8Array(0) })).toThrow(/16,383|16383|WebP/i);
    expect(() => exportOutputDimensions(100, 100, { scale: 0 })).toThrow();
    expect(() => exportOutputDimensions(100, 100, { scale: -0.5 })).toThrow();
    expect(() => exportOutputDimensions(100, 100, { scale: Number.NaN })).toThrow();
    expect(() => exportOutputDimensions(100, 100, { scale: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => exportResizeDimensions(100, 100, { mode: 'pixels', width: 0, height: 10 })).toThrow();
    expect(() => exportResizeDimensions(100, 100, { mode: 'pixels', width: 10.5, height: 10 })).toThrow();
    expect(() => exportResizeDimensions(100, 100, { mode: 'percent', value: 0 })).toThrow();
    expect(() => exportResizeDimensions(100, 100, { mode: 'long-edge', value: -5 })).toThrow();
    // Extreme aspect ratio long-edge resize clamps the minor axis to 1 instead of 0.
    expect(exportResizeDimensions(10_000, 1, { mode: 'long-edge', value: 10 })).toEqual({ width: 10, height: 1 });
    await expect(encodePixelsToBlob({ width: 0, height: 4, data: new Uint8Array(0) }, { format: 'png' })).rejects.toThrow();
    await expect(encodePixelsToBlob(patternPixels(4, 4), { format: 'png', squareSize: 0 })).rejects.toThrow();
    await expect(encodePixelsToBlob(patternPixels(4, 4), { format: 'png', padToSquare: 2 })).rejects.toThrow();
  });
});
