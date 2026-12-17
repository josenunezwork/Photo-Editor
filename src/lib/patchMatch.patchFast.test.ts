import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { inpaint, inpaintDetailed, patchDistanceProbe, type InpaintImage, type InpaintOptions } from './patchMatch';

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return ((s >>> 16) & 0x7fff) / 0x7fff - 0.5;
  };
}

const W = 64, H = 56, HX = 20, HY = 16, HS = 25; // hole border: 100 pixels

/** Grained wood: wavy rings, noise and a slow shading ramp. */
function wood(seed = 5): InpaintImage {
  const rand = lcg(seed);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = 28 * Math.sin(0.6 * (x + 4 * Math.sin(y * 0.09))) + 14 * rand() + 0.3 * y;
      data.set([140 + v, 100 + 0.8 * v, 60 + 0.5 * v, 255], (y * W + x) * 4);
    }
  }
  return { width: W, height: H, data };
}

const cells = (x0: number, y0: number, w: number, h: number) => {
  const c: Array<[number, number]> = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) c.push([x, y]);
  return c;
};
const maskOf = (list: Array<[number, number]>) => {
  const m = new Uint8Array(W * H);
  for (const [x, y] of list) m[y * W + x] = 1;
  return m;
};
const hole = maskOf(cells(HX, HY, HS, HS));
/** 0%: clear of the hole by more than any patch half; 1%: one border pixel touched; 30%: thirty touched. */
const EXCLUSIONS = {
  none: maskOf(cells(HX + HS + 6, HY, 4, 10)),
  one: maskOf(cells(HX + HS, HY + 12, 4, 1)),
  thirty: maskOf([...cells(HX + HS, HY, 3, HS), ...cells(HX + HS - 5, HY - 3, 5, 3)]),
};

function digest(exclude: Uint8Array | null, masked: boolean): string {
  const img = wood();
  const hash = createHash('sha256');
  for (let seed = 1; seed <= 60; seed++) {
    const options: InpaintOptions = {
      seed, patchSize: 3 + 2 * (seed % 3), iterations: 4,
      ...(exclude ? { excludeSourceMask: exclude } : {}), ...(masked ? { ignoreExcludedContext: true } : {}),
    };
    hash.update(inpaintDetailed(img, hole, options).image.data);
  }
  return hash.digest('hex');
}

/** Measured on main (c7f927fb5), where every hole pixel of a context-masked call took the masked distance. */
const MAIN = {
  none: { masked: '4138cbce096cd26267345c1d50dab5b70c03ba2c9fecad2c39fa5e0dca7d7a34', plain: '4138cbce096cd26267345c1d50dab5b70c03ba2c9fecad2c39fa5e0dca7d7a34' },
  one: { masked: '9abf8d21a3c75ebfbdfe7586e69e166c07a60373fbfdd31828b154648b113c51', plain: 'e3e2380726fae0df315c7af69a5dbbbce77f5f6c838bd4fc057d02288106b5ed' },
  thirty: { masked: '9bc15a2eb955a4c0bf05ebc3d156f1c34c0dd633e0b505e8cea7386758f002eb', plain: '7aa1d1531385461a6d10fe6e613503f6922feb1e8e5e3e06f4ee14bb8a6740ed' },
} as const;
const MAIN_DEFAULT = '87a8527c562f309685779b6c5650d9500465c55461545c8d98961eba41f78859';
const MAIN_SPOT_HEAL = 'd2b38365ea59377169ecb6fd3f26ae4e93c76353fef450d01442341321bb7649';

describe('patchMatch per-pixel distance dispatch', () => {
  afterEach(() => {
    patchDistanceProbe.compare = null;
  });

  it('stays byte-identical to main over 60 seeds for 0%, 1% and 30% excluded border, masked or not', () => {
    for (const key of ['none', 'one', 'thirty'] as const) {
      expect(digest(EXCLUSIONS[key], true), `${key} masked`).toBe(MAIN[key].masked);
      expect(digest(EXCLUSIONS[key], false), `${key} plain`).toBe(MAIN[key].plain);
    }
  });

  it('leaves the default path (inpaint, Spot Heal options) byte-identical to main over 60 seeds', () => {
    expect(digest(null, false)).toBe(MAIN_DEFAULT);
    const img = wood();
    const hash = createHash('sha256');
    for (let seed = 1; seed <= 60; seed++) hash.update(inpaint(img, hole, { seed, patchSize: 7, iterations: 6 }).data);
    expect(hash.digest('hex')).toBe(MAIN_SPOT_HEAL);
  });

  it('sends fully usable patches to the unmasked distance, which returns the masked distance exactly', () => {
    for (const key of ['none', 'one', 'thirty'] as const) {
      let unmaskedCalls = 0, maskedCalls = 0, mismatches = 0;
      patchDistanceProbe.compare = (masked, used, unmaskedDispatch) => {
        if (unmaskedDispatch) unmaskedCalls++;
        else maskedCalls++;
        if (!Object.is(masked, used)) mismatches++;
      };
      for (let seed = 1; seed <= 6; seed++) {
        inpaintDetailed(wood(), hole, {
          seed, patchSize: 3 + 2 * (seed % 3), iterations: 2, excludeSourceMask: EXCLUSIONS[key], ignoreExcludedContext: true,
        });
      }
      const share = maskedCalls / (maskedCalls + unmaskedCalls);
      console.info(`[patchMatch.patchFast] ${key}: unmasked=${unmaskedCalls} masked=${maskedCalls} mismatches=${mismatches}`);
      expect(mismatches).toBe(0);
      expect(unmaskedCalls).toBeGreaterThan(0);
      const [low, high] = key === 'none' ? [0, 0] : key === 'one' ? [1e-9, 0.05] : [0.05, 0.5];
      expect(share).toBeGreaterThanOrEqual(low);
      expect(share).toBeLessThanOrEqual(high);
    }
  });
});
