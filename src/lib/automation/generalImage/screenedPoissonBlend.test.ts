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

  it('matches a cold solve at four times the sample density along a measured seam', () => {
    const solve = (scale: number) => {
      const edge = 12 * scale;
      const { draft, mask } = fixture(128 * scale, 128 * scale, x => gray(x < edge ? 180 : 120), x => x >= edge);
      const result = screenedPoissonBlend(draft, mask, undefined, undefined, scale);
      expect(result.drivenSamples).toBe(128 * scale);
      expect(maxCollateral(draft, result.raster, mask)).toBe(0);
      return result.raster;
    };
    const preview = solve(1);
    const native = solve(4);
    let maxDrift = 0;
    for (let x = 12; x < 128; x++) {
      const downsampled = (read(native, 4 * x, 258) + read(native, 4 * x + 1, 258)
        + read(native, 4 * x + 2, 258) + read(native, 4 * x + 3, 258)) / 4;
      maxDrift = Math.max(maxDrift, Math.abs(read(preview, x, 64) - downsampled));
    }
    console.info('screenedPoissonBlend scale', { maxDrift });
    expect(maxDrift).toBeLessThanOrEqual(1.5);
  });

  it('propagates a wide harmonize fallback beyond the narrow edge without crossing hardware', () => {
    const { draft, mask } = fixture(320, 256, x => gray(x < 8 ? 154 : x === 296 ? 30 : 120), x => x >= 8);
    const narrow = screenedPoissonBlend(draft, mask);
    const wide = screenedPoissonBlend(draft, mask, undefined, { kind: 'contour-colour', foreground: draft });
    expect(wide.contourApplied).toBe(false);
    expect(wide.drivenSamples).toBeGreaterThan(0);
    expect(wide.stoppedInteriorEdges).toBeGreaterThan(0);
    expect(maxCollateral(draft, wide.raster, mask)).toBe(0);
    expect(read(narrow.raster, 160, 128)).toBe(120);
    expect(read(wide.raster, 160, 128)).toBeGreaterThanOrEqual(143);
    expect(read(wide.raster, 296, 128)).toBe(30);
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

  it('pins a reliable boundary more tightly and leaves a protected dark obstacle alone', () => {
    const { draft, mask } = fixture(63, 61, (x, y) => {
      if (x === 5 && y >= 12 && y < 48) return gray(24);
      if (x >= 25 && x <= 29) return gray(33);
      return gray(x < 6 ? 184 : 124);
    }, x => x >= 6);
    const original = screenedPoissonBlend(draft, mask);
    const stronger = screenedPoissonBlend(draft, mask, undefined, { kind: 'strong-boundary' });
    expect(read(stronger.raster, 6, 4)).toBeGreaterThan(read(original.raster, 6, 4));
    expect(read(stronger.raster, 6, 28) - read(original.raster, 6, 28)).toBeLessThanOrEqual(1);
    expect(read(stronger.raster, 27, 28)).toBe(33);
    expect(maxCollateral(draft, stronger.raster, mask)).toBe(0);
    expect(stronger.drivenSamples).toBeGreaterThan(0);
    expect(stronger.stoppedBoundarySamples).toBeGreaterThan(0);
    console.info('strong-boundary contour', {
      reached: stronger.boundarySamples, triggered: stronger.drivenSamples,
      adversarialRejected: stronger.stoppedBoundarySamples,
    });
  });

  it('extends a coherent additive correction across a connected repair interior', () => {
    const supported = (x: number, y: number) => x >= 8 && x < 73 && y >= 7 && y < 54;
    const { draft, mask } = fixture(83, 65, (x, y) => {
      if (x >= 36 && x <= 39 && y >= 25 && y <= 34) return gray(30);
      if (x === 35 && y === 29) return [121, 121, 121, 63];
      return gray(supported(x, y) ? 121 : 144);
    }, (x, y) => supported(x, y) && !(x === 34 && y === 29));
    const original = screenedPoissonBlend(draft, mask);
    const broad = screenedPoissonBlend(draft, mask, undefined, { kind: 'contour-colour' });
    expect(read(original.raster, 48, 30)).toBeLessThan(139);
    expect(read(broad.raster, 48, 30)).toBe(144);
    expect(read(broad.raster, 37, 29)).toBe(30);
    expect(read(broad.raster, 35, 29)).toBe(121);
    expect(maxCollateral(draft, broad.raster, mask)).toBe(0);
    expect(broad.contourInliers).toBeGreaterThan(0);
  });

  it('estimates layer gain from a feather without changing the underlying pixels', () => {
    const supported = (x: number, y: number) => x >= 5 && x < 52 && y >= 5 && y < 41;
    const alpha = (x: number, y: number) => {
      if (!supported(x, y)) return 0;
      return Math.min(x - 5, 51 - x, y - 5, 40 - y) === 0 ? 64 : 255;
    };
    const target = 110;
    const transformed = 153;
    const { draft: foreground } = fixture(57, 47, (x, y) => [transformed, transformed, transformed, alpha(x, y)], supported);
    const { draft, mask } = fixture(57, 47, (x, y) => {
      const cover = alpha(x, y) / 255;
      const value = cover * srgbToLinearChannel(transformed / 255) + (1 - cover) * srgbToLinearChannel(target / 255);
      return gray(Math.round(255 * linearToSrgbChannel(value)));
    }, (x, y) => supported(x, y) && !(x === 30 && y === 29));
    const broad = screenedPoissonBlend(draft, mask, undefined, { kind: 'contour-colour', foreground });
    expect(read(broad.raster, 25, 26)).toBe(target);
    expect(read(broad.raster, 5, 20)).toBe(target);
    expect(read(broad.raster, 30, 29)).toBe(transformed);
    expect(maxCollateral(draft, broad.raster, mask)).toBe(0);
    expect(broad.contourInliers).toBeGreaterThan(0);
  });

  it('rejects contour colour when a real edge or clean surface supplied the samples', () => {
    const edge = fixture(65, 55, x => gray(x < 7 ? 150 : 120), x => x >= 7);
    const kind = { kind: 'contour-colour' } as const;
    const oneSide = screenedPoissonBlend(edge.draft, edge.mask, undefined, kind);
    expect(oneSide.contourInliers).toBeGreaterThan(0);
    expect(oneSide.raster.data).toEqual(screenedPoissonBlend(edge.draft, edge.mask).raster.data);
    const clean = fixture(65, 55, () => gray(145), (x, y) => x >= 7 && x <= 54 && y >= 7 && y <= 43);
    const sham = screenedPoissonBlend(clean.draft, clean.mask, undefined, kind);
    expect(sham.contourSamples).toBeGreaterThan(0);
    expect(sham.contourInliers).toBe(0);
    expect(sham.raster).toBe(clean.draft);
    console.info('contour-colour corroboration', {
      reached: oneSide.contourSamples! + sham.contourSamples!, triggered: oneSide.contourInliers,
      adversarialRejected: sham.contourRejected,
    });
  });
});
