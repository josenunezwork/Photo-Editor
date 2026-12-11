import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { createGeneralImagePreviewCrop, encodeGeneralImagePixels } from './pixels';

vi.mock('@/lib/export/pngWriter', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/export/pngWriter')>();
  return { ...actual, encodeRgba8PngFastBytes: vi.fn(actual.encodeRgba8PngFastBytes) };
});

describe('preview crop memo', () => {
  it('reuses a crop PNG per pixels object, bounded to 16 entries, and never shares a mutable preview', async () => {
    const pixels = encodeGeneralImagePixels(64, 4, new Uint8Array(64 * 4 * 4).fill(9))!;
    const encode = vi.mocked(encodeRgba8PngFastBytes); encode.mockClear();
    const first = await createGeneralImagePreviewCrop(pixels, 'source', 'source', { x: 0, y: 0, width: 2, height: 2 });
    const again = await createGeneralImagePreviewCrop(pixels, 'source', 'source', { x: 0, y: 0, width: 2, height: 2 });
    expect(encode).toHaveBeenCalledTimes(1); expect(again).toEqual(first); expect(again).not.toBe(first); expect(again.crop).not.toBe(first.crop);
    await createGeneralImagePreviewCrop(pixels, 'candidate-1', 'candidate', { x: 0, y: 0, width: 2, height: 2 });
    await createGeneralImagePreviewCrop(encodeGeneralImagePixels(64, 4, new Uint8Array(64 * 4 * 4).fill(9))!, 'source', 'source', { x: 0, y: 0, width: 2, height: 2 });
    expect(encode).toHaveBeenCalledTimes(3);
    for (let x = 1; x <= 15; x += 1) await createGeneralImagePreviewCrop(pixels, 'source', 'source', { x, y: 0, width: 2, height: 2 });
    expect(encode).toHaveBeenCalledTimes(18);
    // Seventeen distinct keys for one object evicted the oldest entry; the newest is still reused.
    await createGeneralImagePreviewCrop(pixels, 'source', 'source', { x: 15, y: 0, width: 2, height: 2 });
    expect(encode).toHaveBeenCalledTimes(18);
    await createGeneralImagePreviewCrop(pixels, 'source', 'source', { x: 0, y: 0, width: 2, height: 2 });
    expect(encode).toHaveBeenCalledTimes(19);
    await expect(createGeneralImagePreviewCrop(pixels, 'source', 'source', { x: 63, y: 0, width: 2, height: 2 })).rejects.toThrow('Invalid inspection crop');
  });
});
