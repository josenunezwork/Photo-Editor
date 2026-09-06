import { describe, expect, it } from 'vitest';

import { deltaE2000Lab, deltaE2000Srgb8, srgb8ToLab, srgb8ToLabInto } from './agentColorDifference';

/**
 * Published CIEDE2000 test vectors from Sharma, Wu & Dalal (2005), Table 1:
 * [L1, a1, b1, L2, a2, b2, expected ΔE00], expected values quoted to the
 * paper's four decimal places. The selection deliberately includes the
 * hue-boundary pairs (rows 9–16 of the paper) that expose incorrect mean-h′
 * handling, plus representative large-difference and near-neutral rows.
 */
const SHARMA_VECTORS: readonly (readonly [number, number, number, number, number, number, number])[] = [
  [50.0, 2.6772, -79.7751, 50.0, 0.0, -82.7485, 2.0425],
  [50.0, 3.1571, -77.2803, 50.0, 0.0, -82.7485, 2.8615],
  [50.0, 2.8361, -74.02, 50.0, 0.0, -82.7485, 3.4412],
  [50.0, -1.3802, -84.2814, 50.0, 0.0, -82.7485, 1.0],
  [50.0, -1.1848, -84.8006, 50.0, 0.0, -82.7485, 1.0],
  [50.0, 2.49, -0.001, 50.0, -2.49, 0.0009, 7.1792],
  [50.0, 2.49, -0.001, 50.0, -2.49, 0.0011, 7.2195],
  [50.0, -0.001, 2.49, 50.0, 0.001, -2.49, 4.8045],
  [50.0, -0.001, 2.49, 50.0, 0.0012, -2.49, 4.7461],
  [50.0, 2.5, 0.0, 50.0, 0.0, -2.5, 4.3065],
  [50.0, 2.5, 0.0, 73.0, 25.0, -18.0, 27.1492],
  [50.0, 2.5, 0.0, 61.0, -5.0, 29.0, 22.8977],
  [50.0, 2.5, 0.0, 56.0, -27.0, -3.0, 31.903],
  [50.0, 2.5, 0.0, 58.0, 24.0, 15.0, 19.4535],
  [50.0, 2.5, 0.0, 50.0, 3.1736, 0.5854, 1.0],
  [60.2574, -34.0099, 36.2677, 60.4626, -34.1751, 39.4387, 1.2644],
  [63.0109, -31.0961, -5.8663, 62.8187, -29.7946, -4.0864, 1.263],
  [35.0831, -44.1164, 3.7933, 35.0232, -40.0716, 1.5901, 1.8645],
  [22.7233, 20.0904, -46.694, 23.0331, 14.973, -42.5619, 2.0373],
  [90.8027, -2.0831, 1.441, 91.1528, -1.6435, 0.0447, 1.4441],
  [6.7747, -0.2908, -2.4247, 5.8714, -0.0985, -2.2286, 0.6377],
  [2.0776, 0.0795, -1.135, 0.9033, -0.0636, -0.5514, 0.9082],
];

describe('deltaE2000Lab (Sharma 2005 test vectors)', () => {
  it.each(SHARMA_VECTORS.map((vector, index) => [index + 1, vector] as const))(
    'matches published vector %d to 1e-4',
    (_row, [l1, a1, b1, l2, a2, b2, expected]) => {
      expect(deltaE2000Lab({ l: l1, a: a1, b: b1 }, { l: l2, a: a2, b: b2 })).toBeCloseTo(expected, 4);
    },
  );

  it('is symmetric on the hue-boundary pair the paper flags', () => {
    const left = { l: 50, a: -1, b: 2 };
    const right = { l: 50, a: 0, b: 0 };
    expect(deltaE2000Lab(left, right)).toBeCloseTo(deltaE2000Lab(right, left), 12);
    expect(deltaE2000Lab(left, right)).toBeCloseTo(2.3669, 4);
  });

  it('is zero for identical colors and positive otherwise', () => {
    expect(deltaE2000Lab({ l: 41.2, a: 8.8, b: -3.4 }, { l: 41.2, a: 8.8, b: -3.4 })).toBe(0);
    expect(deltaE2000Lab({ l: 0, a: 0, b: 0 }, { l: 100, a: 0, b: 0 })).toBeGreaterThan(0);
  });
});

describe('srgb8ToLab', () => {
  it('maps sRGB white to L*=100, a*≈0, b*≈0', () => {
    const white = srgb8ToLab(255, 255, 255);
    expect(white.l).toBeCloseTo(100, 3);
    expect(Math.abs(white.a)).toBeLessThan(0.01);
    expect(Math.abs(white.b)).toBeLessThan(0.01);
  });

  it('maps sRGB black to the origin', () => {
    const black = srgb8ToLab(0, 0, 0);
    expect(black.l).toBeCloseTo(0, 6);
    expect(black.a).toBeCloseTo(0, 6);
    expect(black.b).toBeCloseTo(0, 6);
  });

  it('maps mid gray to a neutral L* near 53.6', () => {
    const gray = srgb8ToLab(128, 128, 128);
    expect(gray.l).toBeCloseTo(53.585, 2);
    expect(Math.abs(gray.a)).toBeLessThan(0.01);
    expect(Math.abs(gray.b)).toBeLessThan(0.01);
  });
});

describe('deltaE2000Srgb8', () => {
  it('reports zero for identical pixels and a large value for black vs white', () => {
    expect(deltaE2000Srgb8(12, 200, 99, 12, 200, 99)).toBe(0);
    expect(deltaE2000Srgb8(0, 0, 0, 255, 255, 255)).toBeGreaterThan(99);
  });

  it('reports a small ΔE for a one-code-value nudge', () => {
    expect(deltaE2000Srgb8(120, 120, 120, 121, 120, 120)).toBeLessThan(1);
  });
});

// Independent frozen pre-extraction formula keeps every floating operation in its original order.
it('writes byte-identical D65 coordinates into reusable output for the sRGB grid', () => {
  const output = new Float64Array(4); output[3] = 123;
  const linear = (v: number) => v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  const f = (v: number) => v > 216 / 24389 ? Math.cbrt(v) : ((24389 / 27) * v + 16) / 116;
  for (let r = 0; r <= 255; r += 17) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) {
    const rl = linear(r), gl = linear(g), bl = linear(b);
    const fx = f((rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047);
    const fy = f((rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175) / 1.0);
    const fz = f((rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883);
    const expected = [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
    srgb8ToLabInto(r, g, b, output);
    expect(Array.from(output)).toEqual([...expected, 123]);
    expect(srgb8ToLab(r, g, b)).toEqual({ l: expected[0], a: expected[1], b: expected[2] });
  }
  expect(() => srgb8ToLabInto(0, 0, 0, new Float64Array(2))).toThrow(RangeError);
});
