import { describe, expect, it } from 'vitest';

import {
  colorTemperatureGain,
  sampleWhiteBalancePatch,
  solveWhiteBalanceForRgb,
  WHITE_BALANCE_PICK_COPY,
} from './whiteBalancePick';

function uniformBuffer(width: number, height: number, rgba: readonly [number, number, number, number]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = rgba[0];
    data[i * 4 + 1] = rgba[1];
    data[i * 4 + 2] = rgba[2];
    data[i * 4 + 3] = rgba[3];
  }
  return { width, height, data };
}

describe('solveWhiteBalanceForRgb', () => {
  it('returns zero temperature and tint for an already neutral grey', () => {
    const result = solveWhiteBalanceForRgb(0.5, 0.5, 0.5);
    expect(result).toEqual({ ok: true, temperature: 0, tint: 0, rgb: [0.5, 0.5, 0.5] });
  });

  it.each([
    ['warm cast', 0.62, 0.54, 0.44],
    ['cool cast', 0.46, 0.52, 0.61],
    ['green fluorescent cast', 0.50, 0.56, 0.51],
    ['magenta cast', 0.55, 0.49, 0.54],
    ['warm-green cast', 0.60, 0.57, 0.46],
    ['cool-magenta cast', 0.49, 0.46, 0.57],
  ] as const)('round-trips %s exactly against colorTemperatureFragmentShader gain', (_label, r, g, b) => {
    const result = solveWhiteBalanceForRgb(r, g, b);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Math.abs(result.temperature)).toBeLessThan(1);
    expect(Math.abs(result.tint)).toBeLessThan(1);

    const [gr, gg, gb] = colorTemperatureGain(result.temperature, result.tint);
    const outR = r * gr;
    const outG = g * gg;
    const outB = b * gb;
    expect(outR).toBeCloseTo(outG, 6);
    expect(outG).toBeCloseTo(outB, 6);
  });

  it('clamps extreme casts cleanly to [-1, 1] without producing NaN', () => {
    const veryWarm = solveWhiteBalanceForRgb(0.9, 0.5, 0.1);
    expect(veryWarm.ok).toBe(true);
    if (veryWarm.ok) {
      expect(veryWarm.temperature).toBe(-1);
      expect(veryWarm.tint).toBeGreaterThanOrEqual(-1);
      expect(veryWarm.tint).toBeLessThanOrEqual(1);
    }

    const zeroBlue = solveWhiteBalanceForRgb(0.8, 0.4, 0);
    expect(zeroBlue.ok).toBe(true);
    if (zeroBlue.ok) {
      expect(Number.isFinite(zeroBlue.temperature)).toBe(true);
      expect(Number.isFinite(zeroBlue.tint)).toBe(true);
      expect(zeroBlue.temperature).toBe(-1);
      expect(zeroBlue.tint).toBe(1);
    }

    const deepMagentaCool = solveWhiteBalanceForRgb(0.1, 0.2, 0.9);
    expect(deepMagentaCool.ok).toBe(true);
    if (deepMagentaCool.ok) {
      expect(deepMagentaCool.temperature).toBe(1);
      expect(deepMagentaCool.tint).toBeGreaterThanOrEqual(-1);
      expect(deepMagentaCool.tint).toBeLessThanOrEqual(1);
    }

    const extremeMagenta = solveWhiteBalanceForRgb(0.7, 0.2, 0.7);
    expect(extremeMagenta.ok).toBe(true);
    if (extremeMagenta.ok) {
      expect(extremeMagenta.temperature).toBeCloseTo(0, 6);
      expect(extremeMagenta.tint).toBe(-1);
    }
  });

  it('rejects near-black and clipped spots with plain copy', () => {
    expect(solveWhiteBalanceForRgb(0.03, 0.02, 0.01)).toEqual({
      ok: false,
      reason: 'dark',
      message: WHITE_BALANCE_PICK_COPY.dark,
    });
    expect(solveWhiteBalanceForRgb(0.99, 0.99, 0.99)).toEqual({
      ok: false,
      reason: 'clipped',
      message: WHITE_BALANCE_PICK_COPY.clipped,
    });
    // Just inside valid bounds succeeds.
    expect(solveWhiteBalanceForRgb(0.05, 0.05, 0.05).ok).toBe(true);
    expect(solveWhiteBalanceForRgb(0.97, 0.96, 0.95).ok).toBe(true);
  });
});

describe('sampleWhiteBalancePatch', () => {
  it('averages a 5x5 patch around the clicked pixel and ignores transparent neighbors', () => {
    const sample = uniformBuffer(7, 7, [153, 128, 102, 255]);
    // Perturb center pixel slightly brighter and one neighbor darker so the 5x5 average differs from center alone.
    const center = (3 * 7 + 3) * 4;
    sample.data[center] = 178;
    const neighbor = (3 * 7 + 4) * 4;
    sample.data[neighbor] = 128;
    // Mark one pixel inside the 5x5 patch transparent so it is excluded.
    const hole = (2 * 7 + 2) * 4;
    sample.data[hole] = 255;
    sample.data[hole + 1] = 0;
    sample.data[hole + 2] = 0;
    sample.data[hole + 3] = 0;

    const picked = sampleWhiteBalancePatch(sample, 3.5 / 7, 3.5 / 7);
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    // Remaining 24 opaque pixels have exact average R = (22*153 + 178 + 128) / 24 = 153!
    expect(picked.rgb[0]).toBeCloseTo(153 / 255, 5);
    expect(picked.rgb[1]).toBeCloseTo(128 / 255, 5);
    expect(picked.rgb[2]).toBeCloseTo(102 / 255, 5);
    expect(picked.temperature).toBeLessThan(0);
  });

  it('rejects transparent center pixels and out-of-bounds coordinates', () => {
    const sample = uniformBuffer(5, 5, [128, 128, 128, 255]);
    const center = (2 * 5 + 2) * 4;
    sample.data[center + 3] = 0;

    expect(sampleWhiteBalancePatch(sample, 0.5, 0.5)).toEqual({
      ok: false,
      reason: 'transparent',
      message: WHITE_BALANCE_PICK_COPY.transparent,
    });
    expect(sampleWhiteBalancePatch(sample, -0.1, 0.5)).toEqual({
      ok: false,
      reason: 'out-of-bounds',
      message: WHITE_BALANCE_PICK_COPY.outOfBounds,
    });
    expect(sampleWhiteBalancePatch(sample, 1, 0.5)).toEqual({
      ok: false,
      reason: 'out-of-bounds',
      message: WHITE_BALANCE_PICK_COPY.outOfBounds,
    });
  });

  it('handles corners and 1x1 samples cleanly', () => {
    const tiny = uniformBuffer(1, 1, [160, 140, 115, 255]);
    const res = sampleWhiteBalancePatch(tiny, 0, 0);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.temperature).toBeLessThan(0);
  });
});
