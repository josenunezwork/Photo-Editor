import { describe, expect, it } from 'vitest';

import { collagePhotoSize } from './collagePhotoFit';
import { COLLAGE_MOST_PIXELS, COLLAGE_SHAPES, collageCanvasSize } from './collageShapes';

describe('the size of a collage and of its photos', () => {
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
});
