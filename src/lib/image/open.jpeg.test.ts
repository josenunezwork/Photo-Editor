import { afterEach, describe, expect, it, vi } from 'vitest';

import { decodeBlobToSrgbBitmap, openImageFile } from './open';

// A JPEG must open even when the optional exact-PNG codec cannot be loaded.
vi.mock('./pngDecoder', () => { throw new Error('PNG codec should not load for a JPEG'); });

class FakeImageElement {
  naturalWidth = 3072;
  naturalHeight = 4096;
  onload: (() => void) | null = null;
  set src(_value: string) { queueMicrotask(() => this.onload?.()); }
}
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
afterEach(() => vi.unstubAllGlobals());

describe('JPEG import without the PNG codec', () => {
  it('uses the browser decoder for direct file opening', async () => {
    vi.stubGlobal('Image', FakeImageElement);
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
    const bitmap = { width: 3072, height: 4096 };
    const decode = vi.fn().mockResolvedValue(bitmap);
    vi.stubGlobal('createImageBitmap', decode);
    const result = await openImageFile(new File([jpeg], 'photo.jpg', { type: 'image/jpeg' }));
    expect(result.bitmap).toBe(bitmap);
    expect(result.width).toBe(3072);
    expect(result.height).toBe(4096);
    expect(decode).toHaveBeenCalledOnce();
  });

  it('uses the same browser path for a JPEG reopened from an archive', async () => {
    const bitmap = { width: 3072, height: 4096 };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    expect(await decodeBlobToSrgbBitmap(new Blob([jpeg], { type: 'image/jpeg' }))).toBe(bitmap);
  });
});
