import { describe, expect, it } from 'vitest';

import { anisotropicDiffusion, type AnisotropicImage } from './anisotropic';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): AnisotropicImage {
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

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
    const variance = (im: AnisotropicImage) => {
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
