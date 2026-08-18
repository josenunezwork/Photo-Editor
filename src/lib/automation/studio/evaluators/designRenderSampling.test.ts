import { describe, expect, it } from 'vitest';
import {
  DESIGN_COVERAGE_GRID_EDGE_V1, assertDesignRenderSampleV1, boxDownsampleDesignRegionV1,
  createDesignCoverageGridV1, designCoverageBpV1, designFramePixelRectV1,
  designRegionEdgeDensityBpV1, designRegionLuminanceSpreadBpV1, extractDesignRegionV1,
  markDesignCoverageV1, splitDesignRegionByOtsuV1,
} from './designRenderSampling';
import type { DesignRenderSampleV1 } from './evaluatorPort';

function solid(width: number, height: number, r: number, g: number, b: number): DesignRenderSampleV1 {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    rgba[index * 4] = r; rgba[index * 4 + 1] = g; rgba[index * 4 + 2] = b; rgba[index * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

function region(width: number, height: number, values: readonly (readonly [number, number, number])[]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const value = values[index] ?? [0, 0, 0];
    rgba[index * 4] = value[0]; rgba[index * 4 + 1] = value[1]; rgba[index * 4 + 2] = value[2];
    rgba[index * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

describe('assertDesignRenderSampleV1', () => {
  it('admits a consistent sample', () => {
    expect(() => assertDesignRenderSampleV1(solid(4, 3, 0, 0, 0))).not.toThrow();
  });

  it.each([
    ['a byte length that disagrees with the dimensions', { width: 4, height: 3, rgba: new Uint8ClampedArray(4) }],
    ['a zero dimension', { width: 0, height: 3, rgba: new Uint8ClampedArray(0) }],
    ['a fractional dimension', { width: 2.5, height: 2, rgba: new Uint8ClampedArray(20) }],
    ['a plain array instead of a clamped byte buffer', { width: 1, height: 1, rgba: [0, 0, 0, 0] as unknown as Uint8ClampedArray }],
  ])('refuses %s whole rather than trimming it', (_label, sample) => {
    expect(() => assertDesignRenderSampleV1(sample as DesignRenderSampleV1)).toThrow(TypeError);
  });
});

describe('designFramePixelRectV1', () => {
  it('maps a permille frame onto pixels by rounding both edges', () => {
    expect(designFramePixelRectV1({ x: 1_000, y: 2_000, width: 4_000, height: 3_000 }, 100, 100))
      .toEqual({ x: 10, y: 20, width: 40, height: 30 });
  });

  it('returns null for a frame that rounds away to nothing', () => {
    // A 0.1% frame in a 100px preview is sub-pixel: not measurable, not zero.
    expect(designFramePixelRectV1({ x: 0, y: 0, width: 10, height: 10 }, 100, 100)).toBeNull();
  });
});

describe('extractDesignRegionV1', () => {
  it('copies the region without aliasing the source buffer', () => {
    const render = solid(8, 8, 10, 20, 30);
    const extracted = extractDesignRegionV1(render, { x: 2, y: 2, width: 4, height: 4 });
    expect(extracted?.width).toBe(4);
    expect(extracted?.rgba).not.toBe(render.rgba);
    extracted!.rgba[0] = 99;
    expect(render.rgba[0]).toBe(10);
  });

  it('decimates by an integer stride when the region exceeds the budget', () => {
    const render = solid(64, 64, 0, 0, 0);
    const extracted = extractDesignRegionV1(render, { x: 0, y: 0, width: 64, height: 64 }, 1_024);
    // stride 2 is the smallest that fits 64x64 into 1024 samples.
    expect(extracted).toEqual(expect.objectContaining({ width: 32, height: 32 }));
  });
});

describe('splitDesignRegionByOtsuV1', () => {
  it('separates two painted colours and calls the minority class ink', () => {
    const dark: readonly [number, number, number] = [0x11, 0x11, 0x11];
    const light: readonly [number, number, number] = [0xff, 0xff, 0xff];
    const pixels = [dark, light, light, light];
    const split = splitDesignRegionByOtsuV1(region(2, 2, pixels));
    expect(split?.ink).toEqual({ r: 0x11, g: 0x11, b: 0x11 });
    expect(split?.ground).toEqual({ r: 0xff, g: 0xff, b: 0xff });
    expect(split?.inkPixels).toBe(1);
    expect(split?.groundPixels).toBe(3);
  });

  it('calls the darker class ink when the two classes are the same size', () => {
    const split = splitDesignRegionByOtsuV1(region(2, 1, [[0, 0, 0], [255, 255, 255]]));
    expect(split?.ink).toEqual({ r: 0, g: 0, b: 0 });
  });

  it('declines to split a flat region instead of inventing a threshold', () => {
    expect(splitDesignRegionByOtsuV1(region(4, 4, Array.from({ length: 16 }, () => [128, 128, 128] as const)))).toBeNull();
  });

  it('declines a region with fewer than two pixels', () => {
    expect(splitDesignRegionByOtsuV1(region(1, 1, [[0, 0, 0]]))).toBeNull();
  });
});

describe('boxDownsampleDesignRegionV1', () => {
  it('averages each block', () => {
    const pixels = [
      [0, 0, 0], [0, 0, 0], [255, 255, 255], [255, 255, 255],
      [0, 0, 0], [0, 0, 0], [255, 255, 255], [255, 255, 255],
    ] as const;
    const reduced = boxDownsampleDesignRegionV1(region(4, 2, pixels), 2);
    expect(reduced?.width).toBe(2);
    expect(reduced?.height).toBe(1);
    expect(Array.from(reduced!.rgba.slice(0, 4))).toEqual([0, 0, 0, 255]);
    expect(Array.from(reduced!.rgba.slice(4, 8))).toEqual([255, 255, 255, 255]);
  });

  it('returns null when the region is smaller than one block', () => {
    expect(boxDownsampleDesignRegionV1(region(3, 3, []), 4)).toBeNull();
  });

  it('refuses a factor below two', () => {
    expect(() => boxDownsampleDesignRegionV1(region(4, 4, []), 1)).toThrow(TypeError);
    expect(() => boxDownsampleDesignRegionV1(region(4, 4, []), 2.5)).toThrow(TypeError);
  });
});

describe('busyness proxies', () => {
  it('reports near-zero edge density and spread for a flat region', () => {
    const flat = region(8, 8, Array.from({ length: 64 }, () => [100, 100, 100] as const));
    expect(designRegionEdgeDensityBpV1(flat)).toBe(0);
    expect(designRegionLuminanceSpreadBpV1(flat)).toBe(0);
  });

  it('reports a high spread for a half-black half-white region', () => {
    const pixels = Array.from({ length: 64 }, (_unused, index) => (
      index % 8 < 4 ? [0, 0, 0] as const : [255, 255, 255] as const
    ));
    const busy = region(8, 8, pixels);
    expect(designRegionEdgeDensityBpV1(busy)).toBeGreaterThan(1_000);
    // A perfect 50/50 split of luminance 0 and 1 has a standard deviation of 0.5.
    expect(designRegionLuminanceSpreadBpV1(busy)).toBe(5_000);
  });

  it('declines a region too small to differentiate', () => {
    expect(designRegionEdgeDensityBpV1(region(1, 1, [[0, 0, 0]]))).toBeNull();
    expect(designRegionLuminanceSpreadBpV1(region(1, 1, [[0, 0, 0]]))).toBeNull();
  });
});

describe('coverage grid', () => {
  it('counts the whole canvas as exactly 10000 bp', () => {
    const grid = createDesignCoverageGridV1();
    markDesignCoverageV1(grid, { x: 0, y: 0, width: 10_000, height: 10_000 });
    expect(designCoverageBpV1(grid)).toBe(10_000);
    expect(grid.length).toBe(DESIGN_COVERAGE_GRID_EDGE_V1 * DESIGN_COVERAGE_GRID_EDGE_V1);
  });

  it('counts overlapping frames once, not twice', () => {
    const grid = createDesignCoverageGridV1();
    markDesignCoverageV1(grid, { x: 0, y: 0, width: 5_000, height: 10_000 });
    markDesignCoverageV1(grid, { x: 2_000, y: 0, width: 5_000, height: 10_000 });
    // The union spans 0..7000 permille horizontally: 70 columns of 100 rows.
    expect(designCoverageBpV1(grid)).toBe(7_000);
  });
});
