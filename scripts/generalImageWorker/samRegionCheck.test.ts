import { describe, expect, it } from 'vitest';
import { cpuBudgetMs, measureBestCpuMs } from '@/test/cpuBudget';

import { SAM_NAME_CHECK_MIN_IOU, SAM_REGION_UNRELIABLE_ROUGHNESS, isUnreliableSamMask, samBoxPixels, samDetectionUnion, samMaskIou, samMaskRoughness, samNameCheck, samNameUnion } from './samRegionCheck';

const size = 64;
function mask(fill: (x: number, y: number) => boolean, width = size, height = size): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (fill(x, y)) alpha[y * width + x] = 255;
  return alpha;
}
const rect = (x0: number, y0: number, x1: number, y1: number) => mask((x, y) => x >= x0 && x < x1 && y >= y0 && y < y1);
/** The 31-bit LCG the reference values were generated with (Lane 6's `roughness` in Python, numpy). */
function speckled(): Uint8Array {
  const alpha = rect(10, 10, 30, 30); let seed = 12345n;
  for (let index = 0; index < 300; index += 1) { seed = (seed * 1103515245n + 12345n) % 2147483648n; alpha[Number(seed % 4096n)] = 255; }
  return alpha;
}

describe('SAM region roughness', () => {
  it('matches the measurement definition on known shapes', () => {
    // Reference values from the Lane 6 `roughness` function on the same masks.
    expect(samMaskRoughness(mask((x, y) => (x - 31.5) ** 2 + (y - 31.5) ** 2 <= 400), size, size)).toBeCloseTo(4.500351603704096, 12);
    expect(samMaskRoughness(speckled(), size, size)).toBeCloseTo(40.96153846153846, 12);
    expect(samMaskRoughness(rect(10, 10, 30, 30), size, size)).toBe(4);
    // The image border is not boundary: a 5 x 5 corner square has 10 edges over sqrt(25).
    expect(samMaskRoughness(mask((x, y) => x < 5 && y < 5, 10, 10), 10, 10)).toBe(2);
    expect(samMaskRoughness(new Uint8Array(16), 4, 4)).toBeNaN();
  });
  it('flags only above the threshold, never an empty mask', () => {
    expect(SAM_REGION_UNRELIABLE_ROUGHNESS).toBe(30);
    expect(isUnreliableSamMask(speckled(), size, size)).toBe(true);
    expect(isUnreliableSamMask(rect(10, 10, 30, 30), size, size)).toBe(false);
    expect(isUnreliableSamMask(new Uint8Array(size * size), size, size)).toBe(false);
    // 400 isolated pixels: 1,600 edges, less the 40 on the image border, over sqrt(400) = 78.
    const sparse = mask((x, y) => x % 2 === 0 && y % 2 === 0 && x < 40 && y < 40);
    expect(samMaskRoughness(sparse, size, size)).toBe(78);
    expect(isUnreliableSamMask(sparse, size, size)).toBe(true);
    expect(() => samMaskRoughness(new Uint8Array(3), 2, 2)).toThrow(RangeError);
  });
  it('treats a clean multi-instance pane bank union as reliable even when total roughness scales with sqrt(N), while still flagging noisy unions', () => {
    // 48 disjoint 12x24 rectangular panes on a 240x160 grid: each pane has roughness ~4.24,
    // so total roughness is ~4.24 * sqrt(48) ~= 29.4..33+ (exceeding 30 as aspect or count grows).
    const w = 320;
    const h = 200;
    const bank = new Uint8Array(w * h);
    let panes = 0;
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 14; col += 1) {
        const x0 = 4 + col * 22;
        const y0 = 6 + row * 46;
        for (let y = y0; y < y0 + 36; y += 1) {
          for (let x = x0; x < x0 + 14; x += 1) bank[y * w + x] = 255;
        }
        panes += 1;
      }
    }
    expect(panes).toBe(56);
    expect(samMaskRoughness(bank, w, h)).toBeGreaterThan(SAM_REGION_UNRELIABLE_ROUGHNESS);
    // Single-mask check keeps its raw threshold, whereas the multi-instance union check evaluates per-component compactness.
    expect(isUnreliableSamMask(bank, w, h)).toBe(true);
    expect(isUnreliableSamMask(bank, w, h, panes)).toBe(false);

    // A speckled/scattered multi-instance mask still fails the union reliability check.
    const noisy = speckled();
    expect(isUnreliableSamMask(noisy, size, size, 4)).toBe(true);
  });
  it('measures 4 MP in well under a second', () => {
    const width = 2048, height = 2048, alpha = new Uint8Array(width * height);
    for (let y = 500; y < 1500; y += 1) alpha.fill(255, y * width + 500, y * width + 1500);
    let roughness = 0;
    const cpuMs = measureBestCpuMs(() => {
      roughness = samMaskRoughness(alpha, width, height);
    });
    expect(roughness).toBe(4);
    expect(cpuMs).toBeLessThan(cpuBudgetMs(1000));
  });
});

describe('SAM name cross-check helpers', () => {
  it('computes IoU on foregrounds and agrees on two empty masks', () => {
    expect(samMaskIou(rect(0, 0, 10, 10), rect(5, 0, 15, 10))).toBeCloseTo(50 / 150, 12);
    expect(samMaskIou(new Uint8Array(4), new Uint8Array(4))).toBe(1);
    expect(() => samMaskIou(new Uint8Array(4), new Uint8Array(5))).toThrow(RangeError);
  });
  it('grows the box by three pixels, truncates corners like the measurement and stays inside the image', () => {
    expect(samBoxPixels([[0.45, 0.18], [0.81, 0.65]], 800, 534)).toEqual({ x0: 357, y0: 93, x1: 651, y1: 350 });
    expect(samBoxPixels([[0, 0], [1, 1]], 10, 10)).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 });
  });
  it('unites detections at or above 0.5, clips them to the grown box and reports the weakest member', () => {
    const inside = rect(20, 20, 30, 30), straddling = rect(25, 0, 35, 64), weak = rect(40, 40, 50, 50), outside = rect(0, 0, 4, 4);
    const union = samNameUnion([{ alpha: inside, score: 0.9 }, { alpha: straddling, score: 0.5 }, { alpha: weak, score: 0.49 }, { alpha: outside, score: 0.95 }], size, size, [[16 / 64, 16 / 64], [40 / 64, 40 / 64]]);
    expect(union).not.toBeNull();
    expect(union!.instances).toBe(2);
    expect(union!.score).toBe(0.5);
    // The box covers 16..39, grown to 13..42: the straddling bar is clipped to rows 13..42.
    expect(union!.alpha).toEqual(mask((x, y) => (x >= 20 && x < 30 && y >= 20 && y < 30) || (x >= 25 && x < 35 && y >= 13 && y < 43)));
    expect(samNameUnion([{ alpha: outside, score: 0.99 }], size, size, [[0.5, 0.5], [0.9, 0.9]])).toBeNull();
    expect(samDetectionUnion([{ alpha: inside, score: 0.8 }, { alpha: outside, score: 0.7 }], size, size)).toMatchObject({ instances: 2, score: 0.7 });
  });
  it('replaces the box mask only below 0.85 IoU, and keeps it when the name finds nothing in the box', () => {
    expect(SAM_NAME_CHECK_MIN_IOU).toBe(0.85);
    const object = rect(20, 20, 40, 40), box = [[16 / 64, 16 / 64], [44 / 64, 44 / 64]] as const;
    const backdrop = rect(14, 14, 44, 44);
    const wrong = samNameCheck(backdrop, [{ alpha: object, score: 0.93 }], size, size, box);
    expect(wrong.iou).toBeCloseTo(400 / 900, 12);
    expect(wrong.replacement).toMatchObject({ instances: 1, score: 0.93, alpha: object });
    // 400 / 441 = 0.907: agreement keeps the box answer.
    expect(samNameCheck(rect(20, 20, 41, 41), [{ alpha: object, score: 0.93 }], size, size, box)).toEqual({ iou: 400 / 441, replacement: null });
    expect(samNameCheck(backdrop, [{ alpha: rect(0, 0, 4, 4), score: 0.93 }], size, size, box)).toEqual({ iou: null, replacement: null });
    expect(samNameCheck(backdrop, [], size, size, box)).toEqual({ iou: null, replacement: null });
  });
});
