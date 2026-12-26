import { afterEach, describe, expect, it, vi } from 'vitest';

import { collagePhotoSize, fitCollagePhoto } from './collagePhotoFit';
import { COLLAGE_MOST_PIXELS, COLLAGE_SHAPES, collageCanvasSize } from './collageShapes';

describe('the size of a collage and of its photos', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('never makes a canvas larger than the app holds, however many large photos there are', () => {
    for (const shape of COLLAGE_SHAPES) {
      const { w, h } = collageCanvasSize(shape, false, Array.from({ length: 9 }, () => 24_000_000));
      expect(w * h, shape.key).toBeLessThanOrEqual(COLLAGE_MOST_PIXELS);
      expect(Math.abs(w / h - shape.w / shape.h), shape.key).toBeLessThan(0.01);
    }
  });

  it('makes each photo just large enough to cover its frame with room to spare, and never enlarges one', () => {
    const frame = { w: 1000, h: 1500 };
    const fitted = collagePhotoSize({ w: 6000, h: 4000 }, frame);
    expect(fitted.w >= frame.w && fitted.h >= frame.h).toBe(true);
    expect(fitted.w * fitted.h).toBeLessThan(6000 * 4000 / 2);
    expect(collagePhotoSize({ w: 800, h: 600 }, frame)).toEqual({ w: 800, h: 600 });
  });

  it('probes an unmeasured photo before deciding whether to shrink it, closing the bitmap either way', async () => {
    const closed: number[] = [];
    const createBitmap = vi.fn(async (_source: unknown, options?: { resizeWidth?: number; resizeHeight?: number }) => {
      const id = closed.length;
      const bitmap = { width: options?.resizeWidth ?? 6000, height: options?.resizeHeight ?? 4000, close: () => closed.push(id) };
      return bitmap;
    });
    class FakeOffscreenCanvas {
      constructor(public width: number, public height: number) {}
      getContext() { return { transferFromImageBitmap: () => undefined }; }
      async convertToBlob() { return new Blob([new Uint8Array(8)], { type: 'image/png' }); }
    }
    vi.stubGlobal('createImageBitmap', createBitmap);
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

    const large = new File(['x'], 'big.jpg', { type: 'image/jpeg' });
    const shrunk = await fitCollagePhoto(large, undefined, { w: 1000, h: 1000 });
    expect(shrunk.name).toBe('big.png');
    expect(createBitmap).toHaveBeenCalledTimes(2);
    expect(closed).toHaveLength(1);

    createBitmap.mockClear();
    closed.length = 0;
    createBitmap.mockImplementationOnce(async () => ({ width: 800, height: 600, close: () => closed.push(99) }));
    const small = new File(['x'], 'small.jpg', { type: 'image/jpeg' });
    expect(await fitCollagePhoto(small, undefined, { w: 1000, h: 1000 })).toBe(small);
    expect(createBitmap).toHaveBeenCalledTimes(1);
    expect(closed).toEqual([99]);
  });
});
