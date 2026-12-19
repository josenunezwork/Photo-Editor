import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadCullFilePreview } from './cullFilePreview';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('loadCullFilePreview canvas cleanup', () => {
  it('zeroes the temporary full-resolution canvas and closes the bitmap on return', async () => {
    const bitmap = { width: 6000, height: 4000, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        drawImage: vi.fn(),
        getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([10, 20, 30, 255]) })),
      })),
    };
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });

    const preview = await loadCullFilePreview(new File(['img'], 'photo.jpg', { type: 'image/jpeg' }));

    expect(preview).toEqual({
      width: 6000,
      height: 4000,
      data: new Uint8Array([10, 20, 30, 255]),
      previewKind: 'raster',
    });
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('zeroes the canvas and closes the bitmap when 2D context is unavailable or readback throws', async () => {
    const bitmap = { width: 4000, height: 3000, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    const missingCtxCanvas = { width: 0, height: 0, getContext: vi.fn(() => null) };
    vi.stubGlobal('document', { createElement: vi.fn(() => missingCtxCanvas) });

    await expect(loadCullFilePreview(new File(['img'], 'no-ctx.jpg', { type: 'image/jpeg' }))).resolves.toBeNull();
    expect(missingCtxCanvas.width).toBe(0);
    expect(missingCtxCanvas.height).toBe(0);
    expect(bitmap.close).toHaveBeenCalledTimes(1);

    const throwingCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        drawImage: vi.fn(),
        getImageData: vi.fn(() => { throw new Error('canvas OOM'); }),
      })),
    };
    vi.stubGlobal('document', { createElement: vi.fn(() => throwingCanvas) });

    await expect(loadCullFilePreview(new File(['img'], 'oom.jpg', { type: 'image/jpeg' }))).rejects.toThrow('canvas OOM');
    expect(throwingCanvas.width).toBe(0);
    expect(throwingCanvas.height).toBe(0);
    expect(bitmap.close).toHaveBeenCalledTimes(2);
  });
});
