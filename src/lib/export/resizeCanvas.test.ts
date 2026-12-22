import { describe, expect, it } from 'vitest';

import { padExportPixelsToCanvas, padExportPixelsToSquare } from './resize';

const source = { width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 4, 5, 6, 0]) };
const at = (image: { width: number; data: ArrayLike<number> }, x: number, y: number) =>
  Array.from({ length: 4 }, (_, channel) => image.data[(y * image.width + x) * 4 + channel]);

describe('padExportPixelsToCanvas', () => {
  it('centres the photo on exactly the canvas and leaves its pixels as they are', () => {
    const out = padExportPixelsToCanvas(source, { width: 4, height: 3 }, [9, 8, 7]);
    expect([out.width, out.height]).toEqual([4, 3]);
    expect([at(out, 0, 0), at(out, 1, 1), at(out, 2, 1), at(out, 3, 2)]).toEqual([[9, 8, 7, 255], [1, 2, 3, 255], [4, 5, 6, 0], [9, 8, 7, 255]]);
  });
  it('leaves the bars see-through without a background, and matches the square on a square', () => {
    expect(at(padExportPixelsToCanvas(source, { width: 3, height: 3 }), 0, 0)).toEqual([0, 0, 0, 0]);
    expect(padExportPixelsToCanvas(source, { width: 5, height: 5 }, [1, 1, 1])).toEqual(padExportPixelsToSquare(source, 5, [1, 1, 1]));
  });
  it('refuses a photo larger than the canvas rather than cropping it', () => {
    expect(() => padExportPixelsToCanvas(source, { width: 1, height: 9 })).toThrow('does not fit');
  });
});
