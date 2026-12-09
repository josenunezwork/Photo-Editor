import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { anisotropicDiffusion } from './anisotropic';
import type { RgbaImage } from './rgbaImage';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

describe('anisotropicDiffusion', () => {
  it('leaves a uniform image unchanged', () => {
    const img = makeImage(24, 24, () => [100, 150, 60, 255]);
    const out = anisotropicDiffusion(img, { iterations: 10 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(100);
      expect(out.data[p * 4 + 1]).toBe(150);
      expect(out.data[p * 4 + 2]).toBe(60);
    }
  });

  it('reduces noise on a flat region', () => {
    const rnd = mulberry32(7);
    const base = 128;
    const noisy = makeImage(40, 40, () => {
      const noise = () => Math.round((rnd() - 0.5) * 70);
      return [base + noise(), base + noise(), base + noise(), 255];
    });
    const variance = (im: RgbaImage) => {
      let acc = 0;
      for (let p = 0; p < im.width * im.height; p += 1) acc += (im.data[p * 4] - base) ** 2;
      return acc / (im.width * im.height);
    };
    const before = variance(noisy);
    const out = anisotropicDiffusion(noisy, { iterations: 15, kappa: 24 });
    expect(variance(out)).toBeLessThan(before * 0.6);
  });

  it('preserves a strong edge while smoothing each side', () => {
    const rnd = mulberry32(42);
    const left = 60;
    const right = 190;
    const noisy = makeImage(48, 24, (x) => {
      const v = x < 24 ? left : right;
      const noise = () => Math.round((rnd() - 0.5) * 24);
      return [v + noise(), v + noise(), v + noise(), 255];
    });
    const out = anisotropicDiffusion(noisy, { iterations: 18, kappa: 18 });
    const at = (x: number, y: number) => out.data[(y * out.width + x) * 4];
    let leftMean = 0;
    let rightMean = 0;
    for (let y = 4; y < 20; y += 1) {
      leftMean += at(8, y);
      rightMean += at(40, y);
    }
    leftMean /= 16;
    rightMean /= 16;
    expect(Math.abs(leftMean - left)).toBeLessThan(12);
    expect(Math.abs(rightMean - right)).toBeLessThan(12);
    // The high-contrast edge survives (not blurred to a mid-gray average).
    expect(rightMean - leftMean).toBeGreaterThan(110);
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(20, 20, (x, y) => [(x * 12) % 256, (y * 12) % 256, 80, x % 2 ? 128 : 255]);
    const out = anisotropicDiffusion(img, { iterations: 8 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic', () => {
    const build = () => makeImage(32, 24, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
    const a = anisotropicDiffusion(build(), { iterations: 10 });
    const b = anisotropicDiffusion(build(), { iterations: 10 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});

describe('anisotropicDiffusion hidden RGB under alpha 0', () => {
  // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
  const build = (hidden: number): RgbaImage =>
    makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden, hidden, hidden, 0]));

  it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
    const run = (i: RgbaImage) => anisotropicDiffusion(i, { iterations: 8, kappa: 150 });
    const a = run(build(110));
    const b = run(build(130));
    for (let p = 0; p < 32 * 16; p += 1) {
      const i = p * 4;
      if (a.data[i + 3] === 0) {
        expect([a.data[i], a.data[i + 1], a.data[i + 2]]).toEqual([110, 110, 110]);
        expect([b.data[i], b.data[i + 1], b.data[i + 2]]).toEqual([130, 130, 130]);
      } else {
        expect(Array.from(a.data.slice(i, i + 4))).toEqual(Array.from(b.data.slice(i, i + 4)));
      }
    }
  });
});
