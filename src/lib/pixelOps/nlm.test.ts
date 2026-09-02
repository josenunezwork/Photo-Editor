import { describe, expect, it } from 'vitest';

import { nonLocalMeans, type NlmImage } from './nlm';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): NlmImage {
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

// Small deterministic PRNG so the "noise" is reproducible across runs.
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

function mseFrom(img: NlmImage, truth: (x: number, y: number) => [number, number, number]): number {
  let acc = 0;
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      const [tr, tg, tb] = truth(x, y);
      const i = (y * img.width + x) * 4;
      acc += (img.data[i] - tr) ** 2 + (img.data[i + 1] - tg) ** 2 + (img.data[i + 2] - tb) ** 2;
    }
  }
  return acc / (img.width * img.height * 3);
}

describe('nonLocalMeans', () => {
  it('leaves a uniform image essentially unchanged', () => {
    const img = makeImage(24, 24, () => [130, 90, 200, 255]);
    const out = nonLocalMeans(img, { searchRadius: 4 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(Math.abs(out.data[p * 4] - 130)).toBeLessThanOrEqual(1);
      expect(Math.abs(out.data[p * 4 + 1] - 90)).toBeLessThanOrEqual(1);
      expect(Math.abs(out.data[p * 4 + 2] - 200)).toBeLessThanOrEqual(1);
    }
  });

  it('is exact on a flat opaque field despite Float32 accumulators', () => {
    // Every neighbour weight is exactly 1 here, so the accumulated sums are small
    // integers that Float32 represents exactly. This pins the narrowing: if an
    // accumulator ever drifted on the trivial case, the whole precision argument
    // (bounded terms, ≤1 LSB of rounding on hard pixels) would be wrong.
    const img = makeImage(24, 24, () => [130, 90, 200, 255]);
    const out = nonLocalMeans(img, { searchRadius: 4 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(130);
      expect(out.data[p * 4 + 1]).toBe(90);
      expect(out.data[p * 4 + 2]).toBe(200);
    }
  });

  it('reduces additive noise on a flat region', () => {
    const rnd = mulberry32(12345);
    const base = 128;
    const noisy = makeImage(48, 48, () => {
      const noise = () => Math.round((rnd() - 0.5) * 80); // ±40
      return [base + noise(), base + noise(), base + noise(), 255];
    });
    const truth = () => [base, base, base] as [number, number, number];
    const before = mseFrom(noisy, truth);
    const out = nonLocalMeans(noisy, { patchRadius: 2, searchRadius: 6, h: 32 });
    const after = mseFrom(out, truth);
    // NLM averages many self-similar patches → large noise-variance drop.
    expect(after).toBeLessThan(before * 0.5);
  });

  it('preserves a strong edge while denoising each side', () => {
    const rnd = mulberry32(999);
    const left = 70;
    const right = 190;
    const noisy = makeImage(48, 32, (x) => {
      const v = x < 24 ? left : right;
      const noise = () => Math.round((rnd() - 0.5) * 40);
      return [v + noise(), v + noise(), v + noise(), 255];
    });
    const out = nonLocalMeans(noisy, { patchRadius: 2, searchRadius: 5, h: 28 });
    // Sample interiors well away from the boundary.
    const at = (x: number, y: number) => out.data[(y * out.width + x) * 4];
    let leftMean = 0;
    let rightMean = 0;
    for (let y = 6; y < 26; y += 1) {
      leftMean += at(6, y);
      rightMean += at(42, y);
    }
    leftMean /= 20;
    rightMean /= 20;
    expect(Math.abs(leftMean - left)).toBeLessThan(12);
    expect(Math.abs(rightMean - right)).toBeLessThan(12);
    // The two regions stay clearly separated (not averaged across the edge).
    expect(rightMean - leftMean).toBeGreaterThan(90);
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(20, 20, (x, y) => [(x * 11) % 256, (y * 11) % 256, 100, x % 2 ? 128 : 255]);
    const out = nonLocalMeans(img, { searchRadius: 3 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('does not pull colour from fully-transparent neighbours (alpha-aware)', () => {
    // Transparent-blue field (hidden RGB) with one opaque red pixel at the centre.
    const W = 11;
    const H = 11;
    const img = makeImage(W, H, (x, y) => (x === 5 && y === 5 ? [255, 0, 0, 255] : [0, 0, 255, 0]));
    const out = nonLocalMeans(img, { patchRadius: 2, searchRadius: 5, h: 32 });
    const c = (5 * W + 5) * 4;
    expect(out.data[c]).toBe(255); // red preserved, not bled to blue
    expect(out.data[c + 1]).toBe(0);
    expect(out.data[c + 2]).toBe(0);
    expect(out.data[c + 3]).toBe(255);
  });

  it('is deterministic', () => {
    const build = () => makeImage(28, 24, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
    const a = nonLocalMeans(build(), { searchRadius: 4 });
    const b = nonLocalMeans(build(), { searchRadius: 4 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
