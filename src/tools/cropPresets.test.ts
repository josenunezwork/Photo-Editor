import { describe, expect, it } from 'vitest';
import { centeredCropRect, cropAspectRatioValue } from './cropPresets';

describe('largest centered crop', () => {
  it.each([
    [{ width: 1200, height: 800 }, { x: 200, y: 0, w: 800, h: 800 }],
    [{ width: 800, height: 1200 }, { x: 0, y: 200, w: 800, h: 800 }],
    [{ width: 800, height: 800 }, { x: 0, y: 0, w: 800, h: 800 }],
  ])('fits a square inside %j', (document, expected) => {
    expect(centeredCropRect('1:1', document)).toEqual(expected);
  });
  it('locks the original ratio while Free remains unconstrained', () => {
    const document = { width: 1200, height: 800 };
    expect(cropAspectRatioValue('original', document)).toBe(1.5);
    expect(cropAspectRatioValue('free', document)).toBeNull();
    expect(cropAspectRatioValue('original', null)).toBeNull();
    expect(centeredCropRect('original', document)).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
    expect(centeredCropRect('free', document)).toEqual(centeredCropRect('original', document));
    expect(cropAspectRatioValue('4:5', document)).toBe(0.8);
    expect(cropAspectRatioValue('9:16', document)).toBe(9 / 16);
  });
});
