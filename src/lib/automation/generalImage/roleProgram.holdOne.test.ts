import { describe, expect, it } from 'vitest';
import { countSubjectComponents, SUBJECT_COMPONENT_LIMITS } from './roleProgram';

type Rect = readonly [number, number, number, number];
function mask(width: number, height: number, rects: readonly Rect[]): Uint8Array {
  const out = new Uint8Array(width * height);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) out.fill(255, y * width + x0, y * width + x1);
  return out;
}
const count = (size: number, rects: readonly Rect[]) => countSubjectComponents(mask(size, size, rects), size, size);

describe('countSubjectComponents', () => {
  it('uses the agreed thresholds', () => {
    expect(SUBJECT_COMPONENT_LIMITS).toMatchObject({ bridgeShortSide: 0.09, minTotalShare: 0.15, minLargestShare: 0.25 });
  });
  it('counts two separate products side by side, at any size', () => {
    expect(count(256, [[8, 60, 100, 200], [156, 60, 248, 200]])).toBe(2);
    expect(count(1000, [[50, 50, 400, 900], [600, 50, 950, 900]])).toBe(2);
    expect(count(2000, [[100, 600, 800, 1400], [1200, 600, 1900, 1400]])).toBe(2);
  });
  it('F1: a cell is on when any pixel in it is on (a 1 px wire joins its ends)', () => {
    expect(count(1000, [[100, 400, 300, 600], [700, 400, 900, 600], [300, 500, 700, 501]])).toBe(1);
  });
  it('F2: gaps up to the bridge join; wider gaps separate', () => {
    expect(count(1000, [[100, 300, 400, 700], [480, 300, 780, 700]])).toBe(1);
    expect(count(1000, [[100, 300, 400, 700], [520, 300, 820, 700]])).toBe(2);
  });
  it('F2: a blob under the size floors does not count', () => {
    // 10% of the total and 11% of the largest: a tag, not a product.
    expect(count(1000, [[100, 200, 400, 700], [700, 200, 850, 310]])).toBe(1);
  });
  it('a product on a non-square frame bridges on the shorter side', () => {
    const w = 1600, h = 800;
    expect(countSubjectComponents(mask(w, h, [[200, 200, 600, 600], [660, 200, 1060, 600]]), w, h)).toBe(1);
    expect(countSubjectComponents(mask(w, h, [[200, 200, 600, 600], [900, 200, 1300, 600]]), w, h)).toBe(2);
  });
  it('is zero for an empty mask and one for a lone product', () => {
    expect(count(128, [])).toBe(0);
    expect(count(128, [[30, 30, 90, 90]])).toBe(1);
  });
});
