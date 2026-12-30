import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { isLineLost, runOn, type Patch } from './runOn';

const W = 120, H = 90;
const isHole = (x: number, y: number): boolean => x >= 45 && x < 75 && y >= 30 && y < 60;
const hole = Uint8Array.from({ length: W * H }, (_, p) => Number(isHole(p % W, Math.floor(p / W))));

function painted(light: (x: number, y: number) => number): Pixels {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p += 1) { const v = light(p % W, Math.floor(p / W)); data.set([v, v * 0.9, v * 0.8, 255], p * 4); }
  return { width: W, height: H, data };
}
/** With a sticker over the hole. */
function covered(from: Pixels): Pixels {
  const data = from.data.slice();
  hole.forEach((is, p) => { if (is) data.set([230, 20, 160, 255], p * 4); });
  return { ...from, data };
}
/** How far the filled hole is from what was there: the mean and the most. */
function off({ left, pixels, top }: Patch, truth: Pixels): { mean: number; most: number } {
  let sum = 0, n = 0, most = 0;
  for (let p = 0; p < pixels.width * pixels.height; p += 1) {
    if (pixels.data[p * 4 + 3] !== 255) continue;
    const to = (Math.floor(p / pixels.width) + top) * W + p % pixels.width + left;
    for (let c = 0; c < 3; c += 1) { const by = Math.abs(pixels.data[p * 4 + c]! - truth.data[to * 4 + c]!); sum += by; n += 1; most = Math.max(most, by); }
  }
  expect(n).toBe(30 * 30 * 3);
  return { mean: sum / n, most };
}

/** Ten pixels of metal and its dark lower edge. */
const rail = (y: number): number => (y >= 40 && y < 50 ? 200 : y >= 50 && y < 52 ? 40 : 96);

describe('runOn', () => {
  it('lets a rail run on under a sticker, and tells when another filling bent it', () => {
    const truth = painted((_, y) => rail(y)), patch = runOn(covered(truth), hole)!;
    expect(off(patch, truth).most).toBeLessThanOrEqual(2);
    expect(isLineLost(painted((x, y) => rail(isHole(x, y) ? y - 4 : y)), patch)).toBe(true);
    expect(isLineLost(covered(truth), patch)).toBe(true);
  });

  it('follows an edge that is not level', () => {
    const truth = painted((x, y) => 80 + 110 * Math.max(0, Math.min(1, 5.5 - Math.abs(y - 45 - 0.1 * (x - 60)))));
    expect(off(runOn(covered(truth), hole)!, truth).mean).toBeLessThan(4);
  });

  it('leaves alone what is right: a true rail is not called lost, and the photo stays outside of the rim', () => {
    const truth = painted((_, y) => rail(y)), given = covered(truth), before = given.data.slice(), { left, pixels, top } = runOn(given, hole)!;
    expect(isLineLost(truth, { left, pixels, top })).toBe(false);
    expect(given.data).toEqual(before);
    for (let p = 0; p < pixels.width * pixels.height; p += 1) if (pixels.data[p * 4 + 3]) {
      const x = p % pixels.width + left, y = Math.floor(p / pixels.width) + top;
      expect(x >= 43 && x < 77 && y >= 28 && y < 62).toBe(true);
    }
  });

  it('says no when a post meets the rail under the sticker', () => {
    expect(runOn(covered(painted((x, y) => (y >= 52 && x >= 58 && x < 62 ? 40 : rail(y)))), hole)).toBeNull();
  });

  it('says no when the rail ends under the sticker', () => {
    expect(runOn(covered(painted((x, y) => (x < 60 ? rail(y) : 96))), hole)).toBeNull();
  });
});
