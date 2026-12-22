import { describe, expect, it, vi } from 'vitest';
import { readableTextInk, textInkPatches, type TextInkRect } from './textInk';

const LIGHT = '#f2f2f4';
const DARK = '#17171a';
/** A photo whose color at a point is `at(x, y)` as [r, g, b, a?]. */
const photo = (at: (x: number, y: number) => readonly number[]) => (rect: TextInkRect) => {
  const data = new Uint8Array(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const [r, g, b, a = 255] = at(rect.x + x, rect.y + y);
    data.set([r!, g!, b!, a], (y * rect.w + x) * 4);
  }
  return { data };
};
const box = { x: 40, y: 30, w: 400, h: 120 };
const ink = (at: (x: number, y: number) => readonly number[]) => readableTextInk(box, photo(at), LIGHT, DARK);

describe('the ink new text starts with', () => {
  it('is dark on a light photo and light on a dark one', () => {
    expect(ink(() => [250, 250, 250])).toBe(DARK);
    expect(ink(() => [20, 24, 30])).toBe(LIGHT);
    expect(ink(() => [255, 220, 40])).toBe(DARK);
    expect(ink(() => [20, 40, 160])).toBe(LIGHT);
  });

  it('goes with most of the box, so a dark label on a white page keeps dark ink', () => {
    expect(ink(x => (x < 180 ? [0, 0, 0] : [255, 255, 255]))).toBe(DARK);
  });

  it('reads only what is under the box', () => {
    expect(ink((x, y) => (x >= 40 && x < 440 && y >= 30 && y < 150 ? [10, 10, 10] : [255, 255, 255]))).toBe(LIGHT);
  });

  it('has no opinion over transparency or when the photo cannot be read', () => {
    expect(ink(() => [255, 255, 255, 0])).toBeNull();
    expect(readableTextInk(box, () => null, LIGHT, DARK)).toBeNull();
  });

  it('reads a bounded number of pixels however large the box is', () => {
    const read = vi.fn(photo(() => [255, 255, 255]));
    readableTextInk({ x: 0, y: 0, w: 9000, h: 6000 }, read, LIGHT, DARK);
    expect(read.mock.calls.reduce((sum, [rect]) => sum + rect.w * rect.h, 0)).toBeLessThanOrEqual(15 * 256);
    for (const patch of textInkPatches({ x: 5, y: 6, w: 3, h: 1 })) expect(patch).toEqual({ x: 5, y: 6, w: 3, h: 1 });
  });
});
