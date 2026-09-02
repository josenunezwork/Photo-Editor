import { describe, expect, it } from 'vitest';

import { anisotropicKuwahara, type KuwaharaImage } from './kuwahara';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): KuwaharaImage {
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

function channelVariance(img: KuwaharaImage, channel: number): number {
  let sum = 0;
  let sum2 = 0;
  const n = img.width * img.height;
  for (let p = 0; p < n; p += 1) {
    const v = img.data[p * 4 + channel];
    sum += v;
    sum2 += v * v;
  }
  const mean = sum / n;
  return sum2 / n - mean * mean;
}

describe('anisotropicKuwahara', () => {
  it('leaves a uniform image unchanged', () => {
    const img = makeImage(24, 24, () => [120, 90, 200, 255]);
    const out = anisotropicKuwahara(img, { radius: 4 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(120);
      expect(out.data[p * 4 + 1]).toBe(90);
      expect(out.data[p * 4 + 2]).toBe(200);
    }
  });

  it('flattens noisy texture (large local-variance drop, painterly smoothing)', () => {
    const rnd = mulberry32(21);
    const img = makeImage(48, 48, () => {
      const n = () => Math.round((rnd() - 0.5) * 80);
      return [130 + n(), 110 + n(), 90 + n(), 255];
    });
    const before = channelVariance(img, 0);
    const out = anisotropicKuwahara(img, { radius: 5 });
    // Averaging within the lowest-variance sector strongly reduces the noise.
    expect(channelVariance(out, 0)).toBeLessThan(before * 0.5);
  });

  it('preserves a strong edge while smoothing each side', () => {
    const rnd = mulberry32(4);
    const left = 60;
    const right = 190;
    const noisy = makeImage(48, 32, (x) => {
      const v = x < 24 ? left : right;
      const n = () => Math.round((rnd() - 0.5) * 24);
      return [v + n(), v + n(), v + n(), 255];
    });
    const out = anisotropicKuwahara(noisy, { radius: 5 });
    const at = (x: number, y: number) => out.data[(y * out.width + x) * 4];
    let leftMean = 0;
    let rightMean = 0;
    for (let y = 6; y < 26; y += 1) {
      leftMean += at(6, y);
      rightMean += at(42, y);
    }
    leftMean /= 20;
    rightMean /= 20;
    expect(Math.abs(leftMean - left)).toBeLessThan(14);
    expect(Math.abs(rightMean - right)).toBeLessThan(14);
    expect(rightMean - leftMean).toBeGreaterThan(110);
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255]);
    const out = anisotropicKuwahara(img, { radius: 4 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('does not pull colour from fully-transparent neighbours (alpha-aware)', () => {
    const W = 11;
    const H = 11;
    const img = makeImage(W, H, (x, y) => (x === 5 && y === 5 ? [255, 0, 0, 255] : [0, 0, 255, 0]));
    const out = anisotropicKuwahara(img, { radius: 4 });
    const c = (5 * W + 5) * 4;
    expect(out.data[c]).toBe(255);
    expect(out.data[c + 1]).toBe(0);
    expect(out.data[c + 2]).toBe(0);
    expect(out.data[c + 3]).toBe(255);
  });

  it('is deterministic', () => {
    const build = () => makeImage(36, 28, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
    const a = anisotropicKuwahara(build(), { radius: 5 });
    const b = anisotropicKuwahara(build(), { radius: 5 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('stays strictly local (no sector state carries between pixels)', () => {
    // The sector accumulators are allocated once and cleared per pixel. If any
    // clear were dropped, every pixel would inherit the row-major-previous
    // pixel's sums and the filter would stop being local — a far-away edit would
    // shift output everywhere downstream of it. Influence here is bounded by
    // max(radius, tensorRadius + 1) = 5, so column 20 onward must be untouched.
    const rnd = mulberry32(77);
    const noise = () => Math.round(rnd() * 255);
    const base: [number, number, number, number][] = [];
    for (let i = 0; i < 40 * 40; i += 1) base.push([noise(), noise(), noise(), 255]);

    const original = makeImage(40, 40, (x, y) => base[y * 40 + x]);
    const perturbed = makeImage(40, 40, (x, y) => (x < 10 && y < 10 ? [12, 200, 40, 255] : base[y * 40 + x]));

    const a = anisotropicKuwahara(original, { radius: 5, tensorRadius: 2 });
    const b = anisotropicKuwahara(perturbed, { radius: 5, tensorRadius: 2 });

    for (let y = 0; y < 40; y += 1) {
      for (let x = 20; x < 40; x += 1) {
        const i = (y * 40 + x) * 4;
        expect([a.data[i], a.data[i + 1], a.data[i + 2]]).toEqual([b.data[i], b.data[i + 1], b.data[i + 2]]);
      }
    }
  });
});
