import { describe, expect, it } from 'vitest';

import { convolveCenterWeight, convolveStroke } from './convolve';

describe('Convolve paint', () => {
  it('pins the GIMP blur and sharpen matrices', () => {
    expect(convolveCenterWeight('blur', 0)).toBe(64);
    expect(convolveCenterWeight('blur', 100)).toBe(0.25);
    expect(convolveCenterWeight('sharpen', 0)).toBe(-512);
    expect(convolveCenterWeight('sharpen', 100)).toBe(-64);
  });

  it('normalizes the 3x3 kernel, clamps edges, and preserves alpha', () => {
    const source = new Uint8Array([
      0, 0, 0, 10, 90, 90, 90, 20,
      180, 180, 180, 30, 255, 255, 255, 40,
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
});
