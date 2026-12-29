import { describe, expect, it } from 'vitest';

import {
  MAX_PYRAMID_DEPTH,
  MERGE_MAX_INPUTS,
  MERGE_MIN_INPUTS,
  MergeInputError,
  assertMergeInputs,
  blendImagesByWeightMaps,
  collapsePyramid,
  expandPlane,
  gaussianBlurPlane,
  laplacian3x3,
  lumaPlane,
  normalizeWeightStack,
  pyramidDepth,
  pyramidLevelDims,
  reducePlane,
  type FloatPlane,
} from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

function plane(width: number, height: number, fill: (x: number, y: number) => number): FloatPlane {
  const data = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data[y * width + x] = fill(x, y);
    }
  }

  return { width, height, data };
}

function solidImage(width: number, height: number, rgba: readonly [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }

  return { width, height, data };
}

describe('pyramidDepth', () => {
  it('is floor(log2(min(w, h))) - 1, floored at 1 and capped at 8', () => {
    expect(pyramidDepth(1, 1)).toBe(1);
    expect(pyramidDepth(8, 8)).toBe(2);
    expect(pyramidDepth(64, 64)).toBe(5);
    expect(pyramidDepth(4000, 3000)).toBe(MAX_PYRAMID_DEPTH);
    // The shorter edge decides.
    expect(pyramidDepth(4096, 32)).toBe(4);
  });
});

describe('reducePlane / expandPlane', () => {
  it('halves each axis with ceil and never produces a zero-size level', () => {
    expect(reducePlane(plane(9, 7, () => 1))).toMatchObject({ width: 5, height: 4 });
    expect(reducePlane(plane(1, 1, () => 1))).toMatchObject({ width: 1, height: 1 });
    expect(pyramidLevelDims(9, 7, 3)).toEqual([
      { width: 9, height: 7 },
      { width: 5, height: 4 },
      { width: 3, height: 2 },
    ]);
  });

  it('preserves a constant field exactly (the 5-tap kernel is normalized)', () => {
    const reduced = reducePlane(plane(16, 16, () => 0.25));

    for (const value of reduced.data) {
      expect(value).toBeCloseTo(0.25, 6);
    }
  });

  it('expands back to the requested size and preserves a constant field', () => {
    const expanded = expandPlane(plane(5, 4, () => 0.75), 9, 7);

    expect(expanded.width).toBe(9);
    expect(expanded.height).toBe(7);
    for (const value of expanded.data) {
      expect(value).toBeCloseTo(0.75, 6);
    }
  });
});

function buildGaussianPyramid(plane: FloatPlane, depth: number): FloatPlane[] {
  const levels: FloatPlane[] = [plane];
  for (let level = 1; level < depth; level += 1) levels.push(reducePlane(levels[level - 1]));
  return levels;
}

function buildLaplacianPyramid(plane: FloatPlane, depth: number): FloatPlane[] {
  const gaussian = buildGaussianPyramid(plane, depth);
  const levels: FloatPlane[] = [];
  for (let level = 0; level < depth - 1; level += 1) {
    const current = gaussian[level];
    const coarser = expandPlane(gaussian[level + 1], current.width, current.height);
    const data = new Float32Array(current.width * current.height);
    for (let i = 0; i < data.length; i += 1) data[i] = current.data[i] - coarser.data[i];
    levels.push({ width: current.width, height: current.height, data });
  }
  levels.push(gaussian[depth - 1]);
  return levels;
}

describe('Laplacian pyramid round trip', () => {
  it('collapse(build(I)) reproduces I within float error', () => {
    for (const [width, height] of [[64, 64], [37, 23], [128, 7]] as const) {
      const source = plane(width, height, (x, y) => (
        0.5 + 0.4 * Math.sin(x / 5) * Math.cos(y / 3.5) + 0.05 * ((x * 7 + y * 13) % 11) / 11
      ));
      const depth = pyramidDepth(width, height);
      const collapsed = collapsePyramid(buildLaplacianPyramid(source, depth));

      expect(collapsed.width).toBe(width);
      expect(collapsed.height).toBe(height);

      let worst = 0;
      for (let i = 0; i < source.data.length; i += 1) {
        worst = Math.max(worst, Math.abs(collapsed.data[i] - source.data[i]));
      }

      expect(worst, `${width}x${height} round trip`).toBeLessThan(1e-5);
    }
  });

  it('keeps the coarsest level as the raw Gaussian residual', () => {
    const source = plane(32, 32, (x, y) => (x + y) / 64);
    const gaussian = buildGaussianPyramid(source, 4);
    const laplacian = buildLaplacianPyramid(source, 4);

    expect(Array.from(laplacian[3].data)).toEqual(Array.from(gaussian[3].data));
    expect(laplacian).toHaveLength(4);
  });

  it('a depth-1 pyramid is the image itself', () => {
    const source = plane(16, 16, (x) => x / 16);
    const levels = buildLaplacianPyramid(source, 1);

    expect(levels).toHaveLength(1);
    expect(Array.from(collapsePyramid(levels).data)).toEqual(Array.from(source.data));
  });
});

describe('gaussianBlurPlane', () => {
  it('preserves a constant field and total energy', () => {
    const blurred = gaussianBlurPlane(plane(24, 24, () => 0.5), 4);

    for (const value of blurred.data) {
      expect(value).toBeCloseTo(0.5, 5);
    }
  });

  it('spreads an impulse symmetrically and monotonically outward', () => {
    const impulse = plane(41, 41, (x, y) => (x === 20 && y === 20 ? 1 : 0));
    const blurred = gaussianBlurPlane(impulse, 4);
    const at = (x: number, y: number): number => blurred.data[y * 41 + x];

    expect(at(20, 20)).toBeGreaterThan(at(23, 20));
    expect(at(23, 20)).toBeGreaterThan(at(28, 20));
    expect(at(23, 20)).toBeCloseTo(at(17, 20), 9);
    expect(at(20, 23)).toBeCloseTo(at(23, 20), 9);
  });

  it('returns a copy, not the input, at sigma 0', () => {
    const source = plane(4, 4, (x) => x);
    const result = gaussianBlurPlane(source, 0);

    expect(result.data).not.toBe(source.data);
    expect(Array.from(result.data)).toEqual(Array.from(source.data));
  });
});

describe('laplacian3x3', () => {
  it('is zero on a constant field and on a linear ramp away from the edges', () => {
    expect(Array.from(laplacian3x3(plane(8, 8, () => 0.3)).data).every((v) => Math.abs(v) < 1e-6)).toBe(true);

    const ramp = laplacian3x3(plane(8, 8, (x) => x / 8));
    for (let y = 1; y < 7; y += 1) {
      for (let x = 1; x < 7; x += 1) {
        expect(Math.abs(ramp.data[y * 8 + x])).toBeLessThan(1e-6);
      }
    }
  });

  it('responds at a step edge', () => {
    const step = laplacian3x3(plane(8, 8, (x) => (x < 4 ? 0 : 1)));

    expect(Math.abs(step.data[3])).toBeGreaterThan(0.5);
    expect(Math.abs(step.data[4])).toBeGreaterThan(0.5);
  });
});

describe('lumaPlane', () => {
  it('uses the Rec. 709 weights on gamma-domain bytes', () => {
    expect(lumaPlane(solidImage(1, 1, [255, 0, 0, 255])).data[0]).toBeCloseTo(0.2126, 6);
    expect(lumaPlane(solidImage(1, 1, [0, 255, 0, 255])).data[0]).toBeCloseTo(0.7152, 6);
    expect(lumaPlane(solidImage(1, 1, [0, 0, 255, 255])).data[0]).toBeCloseTo(0.0722, 6);
    expect(lumaPlane(solidImage(1, 1, [255, 255, 255, 255])).data[0]).toBeCloseTo(1, 6);
  });
});

describe('assertMergeInputs', () => {
  const image = solidImage(4, 4, [10, 20, 30, 255]);

  it('enforces the 2..8 input bound', () => {
    expect(MERGE_MIN_INPUTS).toBe(2);
    expect(MERGE_MAX_INPUTS).toBe(8);
    expect(() => assertMergeInputs([image])).toThrow(MergeInputError);
    expect(() => assertMergeInputs(Array.from({ length: 9 }, () => image))).toThrow(MergeInputError);
    expect(() => assertMergeInputs([image, image])).not.toThrow();
    expect(() => assertMergeInputs(Array.from({ length: 8 }, () => image))).not.toThrow();
  });

  it('rejects mismatched sizes and truncated buffers', () => {
    expect(() => assertMergeInputs([image, solidImage(4, 5, [0, 0, 0, 255])])).toThrow(/same size/);
    expect(() => assertMergeInputs([
      image,
      { width: 4, height: 4, data: new Uint8ClampedArray(8) },
    ])).toThrow(/truncated/);
  });
});

describe('normalizeWeightStack', () => {
  it('scales each pixel column to sum 1 and flags uncovered pixels', () => {
    const a = Float32Array.from([1, 0, 3]);
    const b = Float32Array.from([3, 0, 1]);
    const covered = normalizeWeightStack([a, b], 3);

    expect(Array.from(a)).toEqual([0.25, 0, 0.75]);
    expect(Array.from(b)).toEqual([0.75, 0, 0.25]);
    expect(Array.from(covered)).toEqual([1, 0, 1]);
  });
});

describe('blendImagesByWeightMaps', () => {
  it('reproduces a single dominant input when its weight is 1 everywhere', () => {
    const bright = solidImage(32, 32, [200, 180, 160, 255]);
    const dark = solidImage(32, 32, [20, 30, 40, 255]);
    const result = blendImagesByWeightMaps(
      [bright, dark],
      [new Float32Array(1024).fill(1), new Float32Array(1024)],
    );

    for (let i = 0; i < result.data.length; i += 4) {
      expect(result.data[i]).toBeGreaterThanOrEqual(199);
      expect(result.data[i]).toBeLessThanOrEqual(201);
      expect(result.data[i + 3]).toBe(255);
    }
  });

  it('averages evenly weighted inputs', () => {
    const a = solidImage(32, 32, [100, 100, 100, 255]);
    const b = solidImage(32, 32, [200, 200, 200, 255]);
    const result = blendImagesByWeightMaps(
      [a, b],
      [new Float32Array(1024).fill(1), new Float32Array(1024).fill(1)],
    );

    expect(result.data[0]).toBeGreaterThanOrEqual(149);
    expect(result.data[0]).toBeLessThanOrEqual(151);
  });

  it('emits a fully transparent pixel where every input scores zero (§8.4)', () => {
    const a = solidImage(16, 16, [255, 255, 255, 255]);
    const b = solidImage(16, 16, [0, 0, 0, 255]);
    const weightsA = new Float32Array(256).fill(1);
    const weightsB = new Float32Array(256).fill(1);
    weightsA[0] = 0;
    weightsB[0] = 0;

    const result = blendImagesByWeightMaps([a, b], [weightsA, weightsB]);

    expect(Array.from(result.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(result.data[7]).toBe(255);
  });

  it('averages alpha at full resolution rather than through the pyramid', () => {
    const opaque = solidImage(16, 16, [120, 120, 120, 255]);
    const half = solidImage(16, 16, [120, 120, 120, 100]);
    const result = blendImagesByWeightMaps(
      [opaque, half],
      [new Float32Array(256).fill(1), new Float32Array(256).fill(1)],
    );

    // (255 + 100) / 2 = 177.5
    expect(result.data[3]).toBeGreaterThanOrEqual(177);
    expect(result.data[3]).toBeLessThanOrEqual(178);
  });

  it('is deterministic', () => {
    const build = (): RgbaImage => {
      const image = solidImage(24, 24, [0, 0, 0, 255]);
      for (let p = 0; p < 24 * 24; p += 1) {
        image.data[p * 4] = (p * 37) % 256;
        image.data[p * 4 + 1] = (p * 91) % 256;
        image.data[p * 4 + 2] = (p * 13) % 256;
      }
      return image;
    };
    const weights = (seed: number): Float32Array => (
      Float32Array.from({ length: 576 }, (_, p) => ((p * seed) % 17) / 17)
    );

    const first = blendImagesByWeightMaps([build(), build()], [weights(3), weights(5)]);
    const second = blendImagesByWeightMaps([build(), build()], [weights(3), weights(5)]);

    expect(Array.from(second.data)).toEqual(Array.from(first.data));
  });

  it('rejects a weight-map count or length that does not match the images', () => {
    const image = solidImage(4, 4, [0, 0, 0, 255]);

    expect(() => blendImagesByWeightMaps([image, image], [new Float32Array(16)]))
      .toThrow(/one weight map per image/);
    expect(() => blendImagesByWeightMaps([image, image], [new Float32Array(16), new Float32Array(4)]))
      .toThrow(/does not match the image size/);
  });
});
