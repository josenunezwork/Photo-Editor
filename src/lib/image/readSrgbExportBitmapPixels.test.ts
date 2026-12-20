import { afterEach, describe, expect, it, vi } from 'vitest';

import { readSrgbExportBitmapPixels } from './readSrgbExportBitmapPixels';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('readSrgbExportBitmapPixels', () => {
  it('draws onto an explicit sRGB OffscreenCanvas, returns straight RGBA8 pixels, and clears canvas dimensions', () => {
    const expected = Uint8Array.of(220, 40, 30, 128, 15, 190, 80, 255);
    const contextOptions: unknown[] = [];
    const drawImage = vi.fn();
    const getImageData = vi.fn((_x: number, _y: number, width: number, height: number) => ({
      width,
      height,
      data: new Uint8ClampedArray(expected),
    }));
    const canvases: Array<{ width: number; height: number }> = [];

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        canvases.push(this);
      }
      getContext(kind: string, options?: unknown) {
        contextOptions.push({ kind, options });
        return kind === '2d' ? { drawImage, getImageData } : null;
      }
    }

    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const bitmap = { width: 2, height: 1, close: vi.fn() } as unknown as ImageBitmap;

    const pixels = readSrgbExportBitmapPixels(bitmap);

    expect(pixels).toEqual({ width: 2, height: 1, data: expected });
    expect(contextOptions).toEqual([{ kind: '2d', options: { colorSpace: 'srgb', alpha: true } }]);
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(bitmap, 0, 0, 2, 1);
    expect(getImageData).toHaveBeenCalledExactlyOnceWith(0, 0, 2, 1);
    expect(canvases[0]?.width).toBe(0);
    expect(canvases[0]?.height).toBe(0);
  });

  it('falls back to HTMLCanvasElement when OffscreenCanvas is unavailable and clears canvas dimensions even on failure', () => {
    const expected = Uint8Array.of(10, 20, 30, 64);
    const contextOptions: unknown[] = [];
    const drawImage = vi.fn();
    const getImageData = vi.fn(() => ({ width: 1, height: 1, data: new Uint8ClampedArray(expected) }));
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn((kind: string, options?: unknown) => {
        contextOptions.push({ kind, options });
        return { drawImage, getImageData };
      }),
    };

    vi.stubGlobal('OffscreenCanvas', undefined);
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });
    const bitmap = { width: 1, height: 1, close: vi.fn() } as unknown as ImageBitmap;

    const pixels = readSrgbExportBitmapPixels(bitmap);

    expect(pixels).toEqual({ width: 1, height: 1, data: expected });
    expect(contextOptions).toEqual([{ kind: '2d', options: { colorSpace: 'srgb', alpha: true } }]);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);

    drawImage.mockImplementationOnce(() => { throw new Error('boom'); });
    expect(() => readSrgbExportBitmapPixels(bitmap)).toThrow('boom');
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });
});
