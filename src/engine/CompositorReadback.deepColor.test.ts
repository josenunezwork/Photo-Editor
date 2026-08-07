import { describe, expect, it } from 'vitest';

import {
  DEEP_READBACK_BAND_SCRATCH_BYTES,
  deepReadbackBandRows,
  quantizeFloatRgbaToU16,
  quantizeUnitFloatToU16,
} from './CompositorReadback';

/**
 * Pure halves of the deep-color readback (ADR 0017). The GPU half — float
 * framebuffer render + banded `readPixels(RGBA, FLOAT)` — executes nowhere
 * headless and is owner-verified in a real browser.
 */

describe('quantizeUnitFloatToU16', () => {
  it('maps the canonical table exactly', () => {
    expect(quantizeUnitFloatToU16(0)).toBe(0);
    expect(quantizeUnitFloatToU16(1)).toBe(65_535);
    expect(quantizeUnitFloatToU16(0.5)).toBe(32_768);
  });

  it('clamps out-of-range values instead of wrapping', () => {
    expect(quantizeUnitFloatToU16(-0.25)).toBe(0);
    expect(quantizeUnitFloatToU16(-Infinity)).toBe(0);
    expect(quantizeUnitFloatToU16(1.0001)).toBe(65_535);
    expect(quantizeUnitFloatToU16(Infinity)).toBe(65_535);
  });

  it('rounds to nearest rather than truncating', () => {
    expect(quantizeUnitFloatToU16(1 / 65_535)).toBe(1);
    expect(quantizeUnitFloatToU16(0.4 / 65_535)).toBe(0);
    expect(quantizeUnitFloatToU16(0.6 / 65_535)).toBe(1);
  });
});

describe('quantizeFloatRgbaToU16', () => {
  it('treats alpha exactly like the color channels', () => {
    const source = Float32Array.from([0, 0.5, 1, 0.5]);
    const target = new Uint16Array(4);
    quantizeFloatRgbaToU16(source, 4, target, 0);
    expect(Array.from(target)).toEqual([0, 32_768, 65_535, 32_768]);
    // The alpha slot (index 3) got the same mapping the green slot (index 1) did.
    expect(target[3]).toBe(target[1]);
  });

  it('writes only the requested band at the requested offset', () => {
    const source = Float32Array.from([1, 1, 1, 1, 0.25, 0.25, 0.25, 0.25]);
    const target = new Uint16Array(12).fill(7);
    quantizeFloatRgbaToU16(source, 4, target, 4);
    expect(Array.from(target.subarray(0, 4))).toEqual([7, 7, 7, 7]);
    expect(Array.from(target.subarray(4, 8))).toEqual([65_535, 65_535, 65_535, 65_535]);
    expect(Array.from(target.subarray(8, 12))).toEqual([7, 7, 7, 7]);
  });

  it('clamps negatives and over-range values inside the band loop', () => {
    const source = Float32Array.from([-1, 2, 0.5, Number.NaN]);
    const target = new Uint16Array(4);
    quantizeFloatRgbaToU16(source, 4, target, 0);
    // NaN fails both clamp comparisons and quantizes through Math.round(NaN * k) → NaN → 0
    // via the Uint16Array store (ToIntegerOrInfinity(NaN) = 0): a defined, bounded result.
    expect(Array.from(target)).toEqual([0, 65_535, 32_768, 0]);
  });

  it('throws instead of silently reading or writing out of range', () => {
    const source = new Float32Array(4);
    const target = new Uint16Array(4);
    expect(() => quantizeFloatRgbaToU16(source, 8, target, 0)).toThrow(/exceeds its buffers/);
    expect(() => quantizeFloatRgbaToU16(source, 4, target, 1)).toThrow(/exceeds its buffers/);
  });
});

describe('deepReadbackBandRows', () => {
  it('keeps one reused scratch at or under the 32 MB ceiling', () => {
    const width = 2550; // Print preset
    const rows = deepReadbackBandRows(width);
    expect(rows * width * 16).toBeLessThanOrEqual(DEEP_READBACK_BAND_SCRATCH_BYTES);
    expect((rows + 1) * width * 16).toBeGreaterThan(DEEP_READBACK_BAND_SCRATCH_BYTES);
  });

  it('never returns fewer than one row, even when a single row exceeds the cap', () => {
    expect(deepReadbackBandRows(16_384, 1024)).toBe(1);
  });

  it('covers a full image in ceil(height / rows) reads with no remainder row lost', () => {
    const width = 3300;
    const height = 2550;
    const rows = deepReadbackBandRows(width);
    let covered = 0;
    for (let y = 0; y < height; y += rows) {
      covered += Math.min(rows, height - y);
    }
    expect(covered).toBe(height);
  });

  it('rejects non-positive or fractional widths', () => {
    expect(() => deepReadbackBandRows(0)).toThrow(/positive integer/);
    expect(() => deepReadbackBandRows(2.5)).toThrow(/positive integer/);
  });
});
