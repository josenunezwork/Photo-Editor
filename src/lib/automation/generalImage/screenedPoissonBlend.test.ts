import { describe, expect, it } from 'vitest';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { Raster } from './layerProgramTypes';
import { screenedPoissonBlend } from './screenedPoissonBlend';

type Pixel = readonly [number, number, number, number];

function fixture(
  width: number, height: number,
  pixel: (x: number, y: number) => Pixel,
  authorized: (x: number, y: number) => boolean,
) {
  const data = new Uint8Array(width * height * 4);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      data.set(pixel(x, y), index * 4);
      mask[index] = authorized(x, y) ? 255 : 0;
    }
  }
  return { draft: { width, height, data }, mask };
}

function gray(value: number): Pixel {
  return [value, value, value, 255];
}

function read(raster: Raster, x: number, y: number, channel = 0): number {
  return raster.data[4 * (y * raster.width + x) + channel]!;
}

function maxCollateral(before: Raster, after: Raster, mask: Uint8Array): number {
  let maximum = 0;
  for (let index = 0; index < mask.length; index++) {
    for (let channel = 0; channel < 4; channel++) {
      if (mask[index] && channel < 3) continue;
      const offset = 4 * index + channel;
      maximum = Math.max(maximum, Math.abs(before.data[offset]! - after.data[offset]!));
    }
  }
  return maximum;
}

describe('screenedPoissonBlend', () => {
  it('follows the linear-light screened solution for a smooth straight seam', () => {
    const outside = [180, 116, 43, 255] as const;
    const inside = [120, 87, 82, 255] as const;
    const { draft, mask } = fixture(97, 23, x => x < 3 ? outside : inside, x => x >= 3);
    const result = screenedPoissonBlend(draft, mask);
    // On a half-line the constant-coefficient solution is a decaying exponential.
    const lambda = 0.015;
    const decay = (2 + lambda - Math.sqrt(lambda * (4 + lambda))) / 2;
    for (const distance of [0, 1, 3, 5, 10, 20, 30]) {
      const response = decay ** distance / (lambda + 2 - decay);
      for (let channel = 0; channel < 3; channel++) {
        const fill = srgbToLinearChannel(inside[channel]! / 255);
        const context = srgbToLinearChannel(outside[channel]! / 255);
        const expected = Math.round(255 * linearToSrgbChannel(fill + response * (context - fill)));
        expect(Math.abs(read(result.raster, 3 + distance, 11, channel) - expected)).toBeLessThanOrEqual(1);
      }
    }
    expect(result.drivenSamples).toBe(23);
    expect(maxCollateral(draft, result.raster, mask)).toBe(0);
    expect(read(draft, 3, 11)).toBe(120);
  });

  it('rejects hardware in the exterior and stops propagation into a sharp interior stripe', () => {
    const { draft, mask } = fixture(33, 39, (x, y) => {
      if (x === 3 && y >= 8 && y < 32) return gray(24);
      if (x >= 13 && x <= 16) return gray(33);
      return gray(x < 4 ? 158 : 140);
    }, x => x >= 4);
    const result = screenedPoissonBlend(draft, mask);
    expect(read(result.raster, 4, 3)).toBeGreaterThan(150);
    const halo: number[] = [];
    for (let y = 8; y < 32; y++) {
      for (let x = 4; x <= 7; x++) {
        const actual = read(result.raster, x, y);
        expect(actual).toBeGreaterThanOrEqual(140);
        halo.push(Math.abs(actual - 140));
      }
      for (let x = 13; x <= 16; x++) expect(read(result.raster, x, y)).toBe(33);
    }
    const haloP95 = halo.sort((a, b) => a - b)[Math.ceil(0.95 * halo.length) - 1]!;
    expect(haloP95).toBeLessThanOrEqual(6.5);
    expect(maxCollateral(draft, result.raster, mask)).toBe(0);
    expect(result.boundarySamples).toBeGreaterThan(0);
    expect(result.drivenSamples).toBeGreaterThan(0);
    expect(result.stoppedBoundarySamples).toBeGreaterThan(0);
    expect(result.stoppedInteriorEdges).toBeGreaterThan(0);
    console.info('screenedPoissonBlend hardware', {
      reached: result.boundarySamples, triggered: result.drivenSamples,
      adversarialRejected: result.stoppedBoundarySamples, stoppedInteriorEdges: result.stoppedInteriorEdges,
      haloP95,
    });
  });

  it('preserves excluded neighbours, alpha and disconnected areas, including odd grids', () => {
    const { draft, mask } = fixture(47, 35, (x, y) => {
      if (x === 9 && y >= 8 && y < 16) return [140, 140, 140, 63];
      return gray(x >= 6 && x < 22 ? 140 : 162);
    }, (x, y) => (x >= 6 && x < 22 && !(x === 10 && y >= 8 && y < 16))
      || (x >= 33 && y > 7 && y < 32));
    const snapshots = [draft.data.slice(), mask.slice()];
    const result = screenedPoissonBlend(draft, mask);
    expect(result.raster.data).not.toEqual(draft.data);
    expect(maxCollateral(draft, result.raster, mask)).toBe(0);
    for (let y = 0; y < draft.height; y++) {
      for (let x = 33; x < draft.width; x++) expect(read(result.raster, x, y)).toBe(read(draft, x, y));
    }
    for (let y = 8; y < 16; y++) expect(read(result.raster, 9, y)).toBe(140);
    expect(draft.data).toEqual(snapshots[0]);
    expect(mask).toEqual(snapshots[1]);
  });

  it('returns the original bytes on a continuous ramp or without supported seam evidence', () => {
    const ramp = fixture(45, 32, x => gray(100 + x), (x, y) => x > 6 && x < 30 && y > 5 && y < 26);
    const result = screenedPoissonBlend(ramp.draft, ramp.mask);
    expect(result.boundarySamples).toBeGreaterThan(0);
    expect(result.drivenSamples).toBe(0);
    expect(result.raster).toBe(ramp.draft);
    expect(screenedPoissonBlend(ramp.draft, ramp.mask.map(() => 0)).raster).toBe(ramp.draft);
    expect(screenedPoissonBlend(ramp.draft, ramp.mask.map(() => 255)).raster).toBe(ramp.draft);

    const noise = fixture(31, 32, x => gray(x >= 5 ? 121 : 126), x => x >= 5);
    expect(screenedPoissonBlend(noise.draft, noise.mask, { sigmaFlat: 2 }).raster).toBe(noise.draft);
    expect(screenedPoissonBlend(noise.draft, noise.mask, { sigmaFlat: 0.25 }).drivenSamples).toBe(32);
  });

  it('rejects a clean contour that briefly runs along a real edge', () => {
    const { draft, mask } = fixture(64, 48, (x, y) => gray(x < 14 && y > 16 && y < 27 ? 60 : 162),
      (x, y) => x >= 14 && x < 48 && y >= 6 && y < 41);
    const result = screenedPoissonBlend(draft, mask);
    expect(result.corroboratedSamples).toBeGreaterThan(0);
    expect(result.drivenSamples).toBe(0);
    expect(result.raster).toBe(draft);
    console.info('screenedPoissonBlend clean-edge rejection', {
      reached: result.boundarySamples, adversarialRejected: result.corroboratedSamples,
    });
  });

  it('rejects invalid grids and noise estimates', () => {
    const { draft, mask } = fixture(4, 5, () => gray(140), x => x >= 2);
    expect(() => screenedPoissonBlend(draft, mask.subarray(1))).toThrow(RangeError);
    expect(() => screenedPoissonBlend({ ...draft, width: -4 }, mask)).toThrow(RangeError);
    expect(() => screenedPoissonBlend(draft, mask, { sigmaFlat: Number.NaN })).toThrow(RangeError);
  });
});
