import { afterEach, describe, expect, it, vi } from 'vitest';

import { drawPrintedLine } from '@/lib/text/printedLine';

import { readBrowserRaster } from './browserRaster';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readBrowserRaster', () => {
  it('scales down with maxEdge using OffscreenCanvas when document is absent and closes the bitmap', async () => {
    const close = vi.fn();
    const createBitmap = vi.fn(async () => ({ width: 4000, height: 2000, close }));
    const drawImage = vi.fn();
    const context = {
      imageSmoothingQuality: 'low' as ImageSmoothingQuality,
      drawImage,
      getImageData: vi.fn((_x: number, _y: number, width: number, height: number) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
        colorSpace: 'srgb' as const,
      })),
    };
    const sizes: Array<[number, number]> = [];
    class MockOffscreenCanvas {
      constructor(width: number, height: number) {
        sizes.push([width, height]);
      }

      getContext(): unknown {
        return context;
      }
    }

    vi.stubGlobal('document', undefined);
    vi.stubGlobal('createImageBitmap', createBitmap);
    vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);

    const image = await readBrowserRaster(new Blob([new Uint8Array([1, 2, 3])]), {
      colorSpaceConversion: 'default',
      maxEdge: 1000,
    });

    expect(createBitmap).toHaveBeenCalledWith(expect.any(Blob), {
      colorSpaceConversion: 'default',
      imageOrientation: 'from-image',
    });
    expect(sizes).toEqual([[1000, 500]]);
    expect(context.imageSmoothingQuality).toBe('high');
    expect(drawImage).toHaveBeenCalledWith(expect.objectContaining({ width: 4000, height: 2000 }), 0, 0, 1000, 500);
    expect([image.width, image.height]).toEqual([1000, 500]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('defaults to colorSpaceConversion none, forwards premultiplyAlpha, and closes bitmap on oversized dimensions', async () => {
    const close = vi.fn();
    const createBitmap = vi.fn(async () => ({ width: 40_000, height: 100, close }));
    vi.stubGlobal('document', undefined);
    vi.stubGlobal('createImageBitmap', createBitmap);

    await expect(readBrowserRaster(new Blob([]), { premultiplyAlpha: 'none' }))
      .rejects.toThrow(/maximum supported size/i);
    expect(createBitmap).toHaveBeenCalledWith(expect.any(Blob), {
      colorSpaceConversion: 'none',
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
    });
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('drawPrintedLine', () => {
  it('fills white background, trims overflowing words with an ellipsis, and returns RGBA pixel bytes', () => {
    const fillText = vi.fn();
    const fillRect = vi.fn();
    const context = {
      fillStyle: '',
      font: '',
      fillRect,
      fillText,
      measureText: vi.fn((text: string) => ({ width: text.length * 20 })),
      getImageData: vi.fn((_x: number, _y: number, width: number, height: number) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4).fill(255),
      })),
    };
    class MockOffscreenCanvas {
      constructor(readonly width: number, readonly height: number) {}
      getContext(): unknown { return context; }
    }
    vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);

    const out = drawPrintedLine('Very long caption text', 24, 120, 32);

    expect(fillRect).toHaveBeenCalledWith(0, 0, 120, 32);
    expect(fillText).toHaveBeenCalledWith('Very…', 0, 24 * 0.98);
    expect([out.width, out.height, out.data.byteLength]).toEqual([120, 32, 120 * 32 * 4]);
  });
});
