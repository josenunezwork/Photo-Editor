import { describe, expect, it } from 'vitest';

import { convolveCenterWeight, convolveRegion, convolveSourceRect, convolveStroke, type ConvolveMode } from './convolve';

/** The original per-pixel whole-drawable algorithm, kept here as the byte reference. */
function referenceConvolve(
  source: Uint8Array,
  width: number,
  height: number,
  coverage: Float32Array,
  rect: { x: number; y: number; w: number; h: number },
  mode: ConvolveMode,
  rate: number,
): Uint8Array {
  const output = source.slice();
  const center = convolveCenterWeight(mode, rate);
  const divisor = center + 8;
  for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.h); y += 1) {
    for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.w); x += 1) {
      const amount = Math.min(1, Math.max(0, coverage[y * width + x] ?? 0));
      if (amount <= 0) continue;
      const target = (y * width + x) * 4;
      if (source[target + 3] === 0) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        const original = source[target + channel]!;
        let sum = original * center;
        for (let oy = -1; oy <= 1; oy += 1) {
          const sy = Math.min(height - 1, Math.max(0, y + oy));
          for (let ox = -1; ox <= 1; ox += 1) {
            if (ox === 0 && oy === 0) continue;
            const sx = Math.min(width - 1, Math.max(0, x + ox));
            const tap = (sy * width + sx) * 4;
            // Each neighbour counts as far as it is visible (see convolve.hiddenColour.test.ts).
            sum += original + (source[tap + channel]! - original) * (source[tap + 3]! / 255);
          }
        }
        const filtered = Math.min(255, Math.max(0, sum / divisor));
        output[target + channel] = Math.round(original + (filtered - original) * amount);
      }
    }
  }
  return output;
}

function seededImage(width: number, height: number, seed: number): { pixels: Uint8Array; coverage: Float32Array } {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < pixels.length; index += 1) pixels[index] = Math.floor(next() * 256);
  const coverage = new Float32Array(width * height);
  for (let index = 0; index < coverage.length; index += 1) {
    const value = next();
    coverage[index] = value < 0.3 ? 0 : value > 0.9 ? 1 : value;
  }
  return { pixels, coverage };
}

function packedWindow(pixels: Uint8Array, width: number, rect: { x: number; y: number; w: number; h: number }) {
  const data = new Uint8Array(rect.w * rect.h * 4);
  for (let row = 0; row < rect.h; row += 1) {
    const start = ((rect.y + row) * width + rect.x) * 4;
    data.set(pixels.subarray(start, start + rect.w * 4), row * rect.w * 4);
  }
  return { x: rect.x, y: rect.y, width: rect.w, height: rect.h, data };
}

function packedCoverage(coverage: Float32Array, width: number, rect: { x: number; y: number; w: number; h: number }): Float32Array {
  const out = new Float32Array(rect.w * rect.h);
  for (let row = 0; row < rect.h; row += 1) {
    const start = (rect.y + row) * width + rect.x;
    out.set(coverage.subarray(start, start + rect.w), row * rect.w);
  }
  return out;
}

describe('Convolve paint', () => {
  it('pins the GIMP blur and sharpen matrices', () => {
    expect(convolveCenterWeight('blur', 0)).toBe(64);
    expect(convolveCenterWeight('blur', 100)).toBe(0.25);
    expect(convolveCenterWeight('sharpen', 0)).toBe(-512);
    expect(convolveCenterWeight('sharpen', 100)).toBe(-64);
  });

  it('normalizes the 3x3 kernel, clamps edges, and preserves alpha', () => {
    const source = new Uint8Array([
      0, 0, 0, 10, 90, 90, 90, 255,
      180, 180, 180, 255, 255, 255, 255, 255,
    ]);
    const coverage = new Float32Array([1, 0, 0, 0]);
    const output = convolveStroke(source, 2, 2, coverage, { x: 0, y: 0, w: 1, h: 1 }, 'blur', 100);
    const expected = Math.round((0 * 0.25 + 0 + 0 + 90 + 0 + 90 + 180 + 180 + 255) / 8.25);
    expect(output.slice(0, 4)).toEqual(new Uint8Array([expected, expected, expected, 10]));
    expect(output.slice(4)).toEqual(source.slice(4));
  });

  it('always recomputes from the pristine source and clips by coverage', () => {
    const source = new Uint8Array([
      20, 20, 20, 255, 100, 100, 100, 255, 220, 220, 220, 255,
    ]);
    const coverage = new Float32Array([0, 0.5, 0]);
    const once = convolveStroke(source, 3, 1, coverage, { x: 1, y: 0, w: 1, h: 1 }, 'sharpen', 100);
    const twice = convolveStroke(source, 3, 1, coverage, { x: 1, y: 0, w: 1, h: 1 }, 'sharpen', 100);
    expect(twice).toEqual(once);
    expect(once[0]).toBe(20);
    expect(once[8]).toBe(220);
  });

  it.each([
    ['blur', 50],
    ['blur', 33],
    ['sharpen', 50],
    ['sharpen', 87],
  ] as const)('rounds a region frame to the same bytes as the per-pixel reference (%s, rate %d)', (mode, rate) => {
    const width = 37;
    const height = 29;
    const { pixels, coverage } = seededImage(width, height, rate * 7 + (mode === 'blur' ? 1 : 2));
    const whole = { x: 0, y: 0, w: width, h: height };
    const expected = referenceConvolve(pixels, width, height, coverage, whole, mode, rate);
    expect(convolveStroke(pixels, width, height, coverage, whole, mode, rate)).toEqual(expected);

    // Rects touching every edge and corner, read from windows that hold only the kernel ring.
    for (const rect of [
      { x: 0, y: 0, w: 5, h: 4 },
      { x: width - 6, y: 3, w: 6, h: 7 },
      { x: 9, y: height - 1, w: 11, h: 1 },
      { x: 12, y: 8, w: 13, h: 10 },
      whole,
    ]) {
      const window = packedWindow(pixels, width, convolveSourceRect(rect, width, height));
      const frame = convolveRegion(window, width, height, packedCoverage(coverage, width, rect), rect, mode, rate);
      expect(frame).toEqual(packedWindow(expected, width, rect).data);
    }
  });

  it.each([
    ['blur', 0],
    ['blur', 50],
    ['blur', 100],
    ['sharpen', 0],
    ['sharpen', 50],
    ['sharpen', 100],
  ] as const)('matches the per-pixel reference bit-for-bit on the unrolled opaque fast path (%s, rate %d)', (mode, rate) => {
    const width = 41;
    const height = 31;
    const { pixels, coverage } = seededImage(width, height, rate * 13 + (mode === 'blur' ? 3 : 5));
    // Force every pixel opaque (alpha = 255) to exercise the unrolled 8-tap opaque branch exclusively.
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    const whole = { x: 0, y: 0, w: width, h: height };
    const expected = referenceConvolve(pixels, width, height, coverage, whole, mode, rate);
    expect(convolveStroke(pixels, width, height, coverage, whole, mode, rate)).toEqual(expected);

    for (const rect of [
      { x: 0, y: 0, w: 7, h: 5 },
      { x: width - 5, y: height - 5, w: 5, h: 5 },
      { x: 8, y: 6, w: 19, h: 15 },
    ]) {
      const window = packedWindow(pixels, width, convolveSourceRect(rect, width, height));
      const frame = convolveRegion(window, width, height, packedCoverage(coverage, width, rect), rect, mode, rate);
      expect(frame).toEqual(packedWindow(expected, width, rect).data);
    }
  });

  it('reuses a larger output buffer and returns a view of exactly the rect', () => {
    const width = 8;
    const height = 6;
    const { pixels, coverage } = seededImage(width, height, 11);
    const rect = { x: 2, y: 1, w: 3, h: 2 };
    const scratch = new Uint8Array(4096);
    const frame = convolveRegion(packedWindow(pixels, width, convolveSourceRect(rect, width, height)), width, height, packedCoverage(coverage, width, rect), rect, 'blur', 60, scratch);
    expect(frame.byteLength).toBe(rect.w * rect.h * 4);
    expect(frame.buffer).toBe(scratch.buffer);
  });

  it('refuses a source window that does not reach the kernel ring', () => {
    const width = 8;
    const height = 6;
    const { pixels, coverage } = seededImage(width, height, 5);
    const rect = { x: 2, y: 2, w: 3, h: 2 };
    expect(() => convolveRegion(packedWindow(pixels, width, rect), width, height, packedCoverage(coverage, width, rect), rect, 'sharpen', 50))
      .toThrow('outside its source window');
  });

  it.each(['blur', 'sharpen'] as const)('scales %s strength by opacity and leaves pixels unchanged at opacity 0', (mode) => {
    const width = 17;
    const height = 13;
    const { pixels, coverage } = seededImage(width, height, mode === 'blur' ? 31 : 37);
    const whole = { x: 0, y: 0, w: width, h: height };
    const halfCoverage = Float32Array.from(coverage, (v) => Math.min(1, Math.max(0, v)) * 0.5);

    // opacity = 0.5 matches half-coverage at opacity = 1 bit-for-bit (both convolveStroke and convolveRegion).
    const halfByOpacity = convolveStroke(pixels, width, height, coverage, whole, mode, 80, 0.5);
    const halfByCoverage = convolveStroke(pixels, width, height, halfCoverage, whole, mode, 80, 1);
    expect(halfByOpacity).toEqual(halfByCoverage);

    const rect = { x: 3, y: 2, w: 9, h: 7 };
    const window = packedWindow(pixels, width, convolveSourceRect(rect, width, height));
    const regionHalf = convolveRegion(window, width, height, packedCoverage(coverage, width, rect), rect, mode, 80, undefined, 0.5);
    expect(regionHalf).toEqual(packedWindow(halfByCoverage, width, rect).data);

    // opacity = 0 leaves every pixel byte-identical to source.
    expect(convolveStroke(pixels, width, height, coverage, whole, mode, 80, 0)).toEqual(pixels);
    const regionZero = convolveRegion(window, width, height, packedCoverage(coverage, width, rect), rect, mode, 80, undefined, 0);
    expect(regionZero).toEqual(packedWindow(pixels, width, rect).data);
  });
});
