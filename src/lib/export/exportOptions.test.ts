import { describe, expect, it } from 'vitest';
import { exportResizeDimensions, resolveExportOptions } from './exportOptions';
import { resizeExportPixels } from './resize';

describe('export delivery options', () => {
  it('supports long edge, percent and exact pixels', () => {
    expect(exportResizeDimensions(6000, 4000, { mode: 'long-edge', value: 2048 })).toEqual({ width: 2048, height: 1365 });
    expect(exportResizeDimensions(4000, 6000, { mode: 'percent', value: 25 })).toEqual({ width: 1000, height: 1500 });
    expect(exportResizeDimensions(6000, 4000, { mode: 'pixels', width: 800, height: 800 })).toEqual({ width: 800, height: 800 });
    expect(() => exportResizeDimensions(6000, 4000, { mode: 'pixels', width: Infinity, height: 1 })).toThrow();
  });
  it('applies presets and explicit choices without inheriting source location', () => {
    const source = { width: 6000, height: 4000 };
    expect(resolveExportOptions(source, { format: 'jpeg', preset: 'web', quality: undefined })).toMatchObject({ quality: .82, scale: 2048 / 6000, metadataPolicy: 'strip-all' });
    expect(resolveExportOptions(source, { format: 'jpeg', preset: 'full-quality' })).toMatchObject({ quality: 1, scale: 1 });
    expect(resolveExportOptions(source, { format: 'png', metadata: { author: 'Author' }, metadataPolicy: 'strip-all' }).metadata).toBeUndefined();
    expect(resolveExportOptions(source, { format: 'png', metadata: { author: 'Author' }, metadataPolicy: 'strip-location' }).metadata).toEqual({ author: 'Author' });
  });
  it('resamples in linear light without a straight-alpha canvas round trip', () => {
    const source = { width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]) };
    expect(Array.from(resizeExportPixels(source, 1, 1).data)).toEqual([188, 188, 188, 255]);
    const alpha = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 8, 255, 0, 0, 0]) };
    expect(Array.from(resizeExportPixels(alpha, 1, 1).data)).toEqual([200, 100, 37, 4]);
    expect(resizeExportPixels(alpha, 2, 1)).toBe(alpha);
  });
});

describe('shop square and fine texture', () => {
  it.each([[32, 1], [1, 32]])('keeps dark detail sharp without ringing into white at %i × %i', (width, height) => {
    const data = new Uint8Array(32 * 4);
    for (let i = 0; i < 32; i++) {
      const gray = i >= 13 && i < 20 ? 30 : 255;
      data.set([gray, gray, gray, 255], i * 4);
    }

    const result = resizeExportPixels({ width, height, data }, Math.max(1, width / 4), Math.max(1, height / 4));
    const levels = Array.from({ length: 8 }, (_, i) => result.data[i * 4]);
    // The two dark samples match the independent linear-light Lanczos reference.
    expect(levels.slice(3, 5)).toEqual([137, 42]);
    expect([levels[0], levels[1], levels[6], levels[7]]).toEqual([255, 255, 255, 255]);
  });

  it('fits all content and fills the remaining square with white', async () => {
    const { squareExportPixels } = await import('./resize');
    const source = { width: 4, height: 2, data: new Uint8Array(32).fill(0) };
    for (let p = 3; p < source.data.length; p += 4) source.data[p] = 255;
    const result = squareExportPixels(source, 4, [255, 255, 255]);
    expect(result.width).toBe(4); expect(result.height).toBe(4);
    expect(Array.from(result.data.slice(0, 16))).toEqual(Array(16).fill(255));
    expect(Array.from(result.data.slice(16, 32))).toEqual(Array(4).fill([0, 0, 0, 255]).flat());
    expect(Array.from(result.data.slice(48))).toEqual(Array(16).fill(255));
  });
  it('averages alternating fine texture instead of aliasing it to black or white', () => {
    const data = new Uint8Array(64 * 4);
    for (let x = 0; x < 64; x++) data.set([x % 2 * 255, x % 2 * 255, x % 2 * 255, 255], x * 4);
    const result = resizeExportPixels({ width: 64, height: 1, data }, 8, 1);
    for (let x = 1; x < 7; x++) expect(result.data[x * 4]).toBeGreaterThanOrEqual(187);
    for (let x = 1; x < 7; x++) expect(result.data[x * 4]).toBeLessThanOrEqual(189);
  });
});
