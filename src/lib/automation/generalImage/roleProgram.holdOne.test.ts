import { describe, expect, it } from 'vitest';
import { countSubjectComponents, SUBJECT_COMPONENT_LIMITS } from './roleProgram';

type Rect = readonly [number, number, number, number];
function mask(size: number, rects: readonly Rect[]): Uint8Array {
  const out = new Uint8Array(size * size);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) out.fill(255, y * size + x0, y * size + x1);
  return out;
}
const count = (size: number, rects: readonly Rect[]) => countSubjectComponents(mask(size, rects), size, size);

describe('countSubjectComponents', () => {
  it('counts two separate products', () => {
    expect(count(256, [[8, 8, 72, 72], [150, 150, 220, 220]])).toBe(2);
    expect(count(1000, [[50, 50, 400, 900], [600, 50, 950, 900]])).toBe(2);
  });
  it('counts one product with a hole as one', () => {
    expect(count(256, [[40, 40, 200, 80], [40, 160, 200, 200], [40, 80, 80, 160], [160, 80, 200, 160]])).toBe(1);
  });
  it('bridges a 1-2 px gap at small and large sizes', () => {
    expect(count(256, [[40, 40, 119, 200], [121, 40, 200, 200]])).toBe(1);
    expect(count(64, [[10, 10, 31, 50], [33, 10, 54, 50]])).toBe(1);
    expect(count(2000, [[200, 200, 999, 1800], [1001, 200, 1800, 1800]])).toBe(1);
  });
  it('ignores loose specks', () => {
    expect(count(256, [[40, 40, 200, 200], [4, 4, 7, 7], [240, 10, 243, 13], [10, 240, 12, 242]])).toBe(1);
  });
  it('is zero for an empty mask and one for a lone product', () => {
    expect(count(128, [])).toBe(0);
    expect(count(128, [[30, 30, 90, 90]])).toBe(1);
    expect(SUBJECT_COMPONENT_LIMITS.minShare).toBeGreaterThan(0);
  });
});
