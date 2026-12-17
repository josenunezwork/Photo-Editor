import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { createGeneralImagePreview, encodeGeneralImagePixels } from './pixels';

vi.mock('@/lib/export/pngWriter', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/export/pngWriter')>();
  return { ...original, encodeRgba8PngFastBytes: vi.fn(original.encodeRgba8PngFastBytes) };
});
beforeEach(() => vi.clearAllMocks());
const pixels = () => ({ ...encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 255]))! });

describe('full preview memo', () => {
  it('reuses encoded bytes but returns independent metadata for each consumer', async () => {
    const source = pixels();
    const first = await createGeneralImagePreview(source, 'source', 'source');
    Object.assign(first, { dataUrl: 'changed', width: 99 });
    const second = await createGeneralImagePreview(source, 'result', 'candidate');
    expect(second).toMatchObject({ assetId: 'result', role: 'candidate', width: 1, height: 1 });
    expect(second.dataUrl).not.toBe('changed'); expect(encodeRgba8PngFastBytes).toHaveBeenCalledTimes(1);
  });
  it('invalidates on pixel or dimension changes and does not cache invalid images', async () => {
    const source = pixels(); const first = await createGeneralImagePreview(source, 'source', 'source');
    source.rgbaBase64 = encodeGeneralImagePixels(1, 1, new Uint8Array([50, 60, 70, 255]))!.rgbaBase64;
    expect((await createGeneralImagePreview(source, 'source', 'source')).dataUrl).not.toBe(first.dataUrl);
    source.height = 2;
    await expect(createGeneralImagePreview(source, 'source', 'source')).rejects.toThrow();
    source.height = 1;
    source.width = 2;
    await expect(createGeneralImagePreview(source, 'source', 'source')).rejects.toThrow();
    source.rgbaBase64 = encodeGeneralImagePixels(2, 1, new Uint8Array([50, 60, 70, 255, 50, 60, 70, 255]))!.rgbaBase64;
    expect(await createGeneralImagePreview(source, 'source', 'source')).toMatchObject({ width: 2, height: 1 });
    expect(encodeRgba8PngFastBytes).toHaveBeenCalledTimes(3);
  });
  it('isolates different source objects even when their metadata matches', async () => {
    await createGeneralImagePreview(pixels(), 'source', 'source');
    await createGeneralImagePreview(pixels(), 'source', 'source');
    expect(encodeRgba8PngFastBytes).toHaveBeenCalledTimes(2);
  });
});
