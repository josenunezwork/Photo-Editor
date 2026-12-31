import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { oldGroundIn } from './oldGround';

type Color = readonly [number, number, number];
const GRAY: Color = [188, 188, 190], BEIGE: Color = [232, 220, 198], STEEL: Color = [120, 100, 90];
/** Two bands with a gap between them, on `ground`; `gap` is what shows through. */
const bands = (ground: Color, gap: Color, size = 200): Pixels => {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) data.set([...(y < 40 || y >= 160 || x < 60 || x >= 140 ? ground : x >= 95 && x < 105 ? gap : STEEL), 255], (y * size + x) * 4);
  return { width: size, height: size, data };
};

describe('the old ground in a gap', () => {
  it('is found where it was kept, and nothing where the new ground shows through', () => {
    // The gap is from 47.5 % to 52.5 %.
    const at = oldGroundIn(bands(GRAY, GRAY), bands(BEIGE, GRAY));
    expect(Math.abs((at?.x ?? 0) - 50)).toBeLessThanOrEqual(2);
    expect(Math.abs((at?.y ?? 0) - 50)).toBeLessThanOrEqual(2);
    expect(oldGroundIn(bands(GRAY, GRAY), bands(BEIGE, BEIGE))).toBeNull();
  });

  it('says nothing where no new ground was laid, or the thing lies elsewhere than in its photo', () => {
    expect(oldGroundIn(bands(GRAY, GRAY), bands(GRAY, GRAY))).toBeNull();
    expect(oldGroundIn(bands(GRAY, GRAY), bands(BEIGE, GRAY, 180))).toBeNull();
  });
});
