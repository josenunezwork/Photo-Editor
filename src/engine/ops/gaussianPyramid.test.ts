import { describe, expect, it } from 'vitest';
import {
  GAUSSIAN_DIRECT_SIGMA_MAX,
  gaussianAxisLevels,
  gaussianPyramidLevels,
  gaussianPyramidPlan,
} from './gaussianPyramid';
import { getOpDefinition } from './registry';

const BIG = 8192; // large enough that the sigma target, never the extent, drives level counts

describe('gaussianAxisLevels', () => {
  it('uses the direct FIR path (0 levels) for sigma at or below the cap', () => {
    expect(gaussianAxisLevels(0, BIG)).toBe(0);
    expect(gaussianAxisLevels(1.5, BIG)).toBe(0);
    expect(gaussianAxisLevels(GAUSSIAN_DIRECT_SIGMA_MAX, BIG)).toBe(0);
  });

  it('engages one level just past the cap and doubles the reach per level', () => {
    expect(gaussianAxisLevels(GAUSSIAN_DIRECT_SIGMA_MAX + 0.5, BIG)).toBe(1);
    expect(gaussianAxisLevels(80, BIG)).toBe(1); // 80 / 2 = 40 fits
    expect(gaussianAxisLevels(80.1, BIG)).toBe(2); // needs a second halving
    expect(gaussianAxisLevels(160, BIG)).toBe(2); // 160 / 4 = 40
    expect(gaussianAxisLevels(300, BIG)).toBe(3); // 300 / 8 = 37.5
  });

  it('is monotonic non-decreasing in sigma', () => {
    let prev = 0;
    for (let sigma = 0; sigma <= 400; sigma += 0.25) {
      const levels = gaussianAxisLevels(sigma, BIG);
      expect(levels).toBeGreaterThanOrEqual(prev);
      prev = levels;
    }
  });

  it('never downsamples an axis below one pixel (extent cap)', () => {
    // A 4px axis can be halved at most twice (4 -> 2 -> 1).
    expect(gaussianAxisLevels(300, 4)).toBe(2);
    expect(gaussianAxisLevels(300, 1)).toBe(0);
  });

  it('treats negative sigma as zero', () => {
    expect(gaussianAxisLevels(-50, BIG)).toBe(0);
  });
});

describe('gaussianPyramidPlan residual sigma', () => {
  it('reduces the residual sigma to at most the FIR cap for every sigma up to 300', () => {
    for (let sigma = 0; sigma <= 300; sigma += 0.5) {
      const plan = gaussianPyramidPlan(sigma, sigma, BIG, BIG);
      expect(plan.residualSigmaX).toBeLessThanOrEqual(GAUSSIAN_DIRECT_SIGMA_MAX + 1e-9);
      expect(plan.residualSigmaY).toBeLessThanOrEqual(GAUSSIAN_DIRECT_SIGMA_MAX + 1e-9);
      // Residual scaled back up by the pyramid factor recovers the requested sigma.
      expect(plan.residualSigmaX * 2 ** plan.levelsX).toBeCloseTo(sigma, 6);
    }
  });

  it('keeps sigma <= 40 on the direct path (levels 0) for bit-stability', () => {
    expect(gaussianPyramidPlan(40, 40, BIG, BIG).levels).toBe(0);
    expect(gaussianPyramidPlan(0, 0, BIG, BIG).levels).toBe(0);
    expect(gaussianPyramidPlan(40.5, 40.5, BIG, BIG).levels).toBe(1);
  });
});

describe('gaussianPyramidPlan dimensions', () => {
  it('produces levels + 1 dimension entries, halving only the reduced axes', () => {
    const plan = gaussianPyramidPlan(300, 300, 1024, 512);
    expect(plan.dims).toHaveLength(plan.levels + 1);
    expect(plan.dims[0]).toEqual({ width: 1024, height: 512 });

    for (let i = 1; i < plan.dims.length; i += 1) {
      const prev = plan.dims[i - 1];
      const cur = plan.dims[i];
      expect(cur.width).toBeGreaterThanOrEqual(1);
      expect(cur.height).toBeGreaterThanOrEqual(1);
      expect(cur.width).toBeLessThanOrEqual(prev.width);
      expect(cur.height).toBeLessThanOrEqual(prev.height);
    }

    const last = plan.dims[plan.dims.length - 1];
    expect(last.width).toBe(1024 >> plan.levelsX);
    expect(last.height).toBe(512 >> plan.levelsY);
  });

  it('handles an anisotropic blur without introducing cross-axis reduction', () => {
    // Huge X, zero Y: only the X axis is downsampled; Y stays full-res with no residual Y blur.
    const plan = gaussianPyramidPlan(200, 0, 2000, 2000);
    expect(plan.levelsX).toBeGreaterThan(0);
    expect(plan.levelsY).toBe(0);
    expect(plan.residualSigmaY).toBe(0);
    expect(plan.levels).toBe(plan.levelsX);

    for (const dim of plan.dims) {
      expect(dim.height).toBe(2000); // Y never shrinks
    }
    expect(plan.dims[plan.dims.length - 1].width).toBe(2000 >> plan.levelsX);
  });

  it('drives level count from the larger axis for mixed sigmas', () => {
    const plan = gaussianPyramidPlan(300, 60, 4096, 4096);
    expect(plan.levelsX).toBe(3); // 300 -> 37.5
    expect(plan.levelsY).toBe(1); // 60 -> 30
    expect(plan.levels).toBe(3);
    // Every downsample step reduces at least one axis (no wasted passes).
    for (let i = 1; i < plan.dims.length; i += 1) {
      const shrankX = plan.dims[i].width < plan.dims[i - 1].width;
      const shrankY = plan.dims[i].height < plan.dims[i - 1].height;
      expect(shrankX || shrankY).toBe(true);
    }
  });

  it('agrees with gaussianPyramidLevels for the uniform case', () => {
    const plan = gaussianPyramidPlan(300, 300, 640, 480);
    expect(plan.levels).toBe(gaussianPyramidLevels(300, 640, 480));
  });
});

describe('gaussian-blur param clamps stay consistent with the pyramid cap', () => {
  it('exposes a raised UI max that comfortably exceeds the direct FIR cap', () => {
    const def = getOpDefinition('gaussian-blur');
    const specs = def.params.filter((p) => p.name === 'stdDevX' || p.name === 'stdDevY');
    expect(specs).toHaveLength(2);
    for (const spec of specs) {
      if (spec.kind !== 'slider') {
        throw new Error(`${spec.name} should be a slider`);
      }
      expect(spec.max).toBe(300);
      expect(spec.min).toBe(0);
      expect(spec.max).toBeGreaterThan(GAUSSIAN_DIRECT_SIGMA_MAX);
      // The largest slider value the UI can produce is still fully covered by the pyramid.
      const plan = gaussianPyramidPlan(spec.max, spec.max, BIG, BIG);
      expect(plan.residualSigmaX).toBeLessThanOrEqual(GAUSSIAN_DIRECT_SIGMA_MAX + 1e-9);
    }
  });
});
