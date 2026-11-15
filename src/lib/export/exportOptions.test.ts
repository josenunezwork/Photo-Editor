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
