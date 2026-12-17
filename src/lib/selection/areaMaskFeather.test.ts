import { describe, expect, it, vi } from 'vitest';
import { MASK_EPSILON, ensureFeatheredAreaMask } from './areaMaskFeather';

// Reference: the previous column-major implementation.
function referenceBlur(input: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0 || width <= 0 || height <= 0) return new Float32Array(input);
  const horizontal = new Float32Array(width * height);
  const output = new Float32Array(width * height);
  const span = 2 * radius + 1;
  const invSpan = 1 / span;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const x = k < 0 ? 0 : k >= width ? width - 1 : k;
      sum += input[row + x]!;
    }
    for (let x = 0; x < width; x += 1) {
      horizontal[row + x] = sum * invSpan;
      const removeX = x - radius < 0 ? 0 : x - radius;
      const addX = x + radius + 1 >= width ? width - 1 : x + radius + 1;
      sum += input[row + addX]! - input[row + removeX]!;
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const y = k < 0 ? 0 : k >= height ? height - 1 : k;
      sum += horizontal[y * width + x]!;
    }
    for (let y = 0; y < height; y += 1) {
      output[y * width + x] = sum * invSpan;
      const removeY = y - radius < 0 ? 0 : y - radius;
      const addY = y + radius + 1 >= height ? height - 1 : y + radius + 1;
      sum += horizontal[addY * width + x]! - horizontal[removeY * width + x]!;
    }
  }

  return output;
}


function referenceFeather(raw: Float32Array, w: number, h: number, featherRadiusPx: number): Float32Array {
  const c = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    const v = raw[i]!;
    c[i] = v <= MASK_EPSILON ? 0 : v >= 1 - MASK_EPSILON ? 1 : v;
  }
  const pr = Math.max(1, Math.round(featherRadiusPx / 2));
  const b = referenceBlur(referenceBlur(c, w, h, pr), w, h, pr);
  for (let i = 0; i < b.length; i += 1) {
    const v = b[i]!;
    b[i] = v <= MASK_EPSILON ? 0 : v >= 1 - MASK_EPSILON ? 1 : v;
  }
  return b;
}

function synthetic(w: number, h: number, seed: number): Float32Array {
  const m = new Float32Array(w * h);
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const inBlob = (x - w * 0.5) ** 2 + (y - h * 0.4) ** 2 < (Math.min(w, h) * 0.3) ** 2;
    m[y * w + x] = inBlob ? (rnd() < 0.1 ? rnd() : 1) : (rnd() < 0.02 ? rnd() : 0);
  }
  return m;
}

describe('ensureFeatheredAreaMask (streamed blur)', () => {
  it.each([
    [1, 1, 4], [1, 7, 6], [9, 1, 6], [2, 2, 8], [3, 40, 18], [40, 3, 18], [64, 48, 3], [97, 61, 12], [120, 90, 36],
  ])('matches the reference at %ix%i radius %i', (w, h, radius) => {
    const raw = synthetic(w, h, w * 31 + h);
    const got = ensureFeatheredAreaMask(raw, w, h, { featherRadiusPx: radius });
    const want = referenceFeather(raw, w, h, radius);
    let worst = 0;
    for (let i = 0; i < got.length; i += 1) worst = Math.max(worst, Math.abs(got[i]! - want[i]!));
    expect(worst).toBeLessThan(1e-6);
  });

  it('keeps hard-edged uniform rows exact and does not mutate the input', () => {
    const w = 50; const h = 40;
    const raw = new Float32Array(w * h);
    for (let y = 10; y < 30; y += 1) for (let x = 15; x < 35; x += 1) raw[y * w + x] = 1;
    const copy = new Float32Array(raw);
    const got = ensureFeatheredAreaMask(raw, w, h, { featherRadiusPx: 6 });
    expect(raw).toEqual(copy);
    expect(got[0]).toBe(0);
    expect(got[20 * w + 25]).toBe(1);
    const want = referenceFeather(raw, w, h, 6);
    for (let i = 0; i < got.length; i += 1) expect(Math.abs(got[i]! - want[i]!)).toBeLessThan(1e-6);
  });

  it('keeps the fractionalCount early return when no radius is given', () => {
    const w = 64; const h = 64;
    const raw = new Float32Array(w * h).fill(0.5);
    expect(ensureFeatheredAreaMask(raw, w, h)).toEqual(raw);
  });

  it('allocates a single full-size plane', () => {
    const w = 300; const h = 200;
    const raw = synthetic(w, h, 7);
    const Real = Float32Array;
    let full = 0;
    const Counting = new Proxy(Real, {
      construct(target, args, nt) {
        if (typeof args[0] === 'number' && args[0] >= w * h) full += 1;
        return Reflect.construct(target, args, nt);
      },
    });
    vi.stubGlobal('Float32Array', Counting);
    try {
      ensureFeatheredAreaMask(raw, w, h, { featherRadiusPx: 12 });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(full).toBe(1);
  });
});
