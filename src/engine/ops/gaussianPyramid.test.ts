import { describe, expect, it } from 'vitest';
import {
  GAUSSIAN_DIRECT_SIGMA_MAX,
  GAUSSIAN_MIN_REDUCE_EXTENT,
  gaussianAxisLevels,
  gaussianPyramidLevels,
  gaussianPyramidPlan,
  paddedPyramidHalfExtent,
  EXACT_GAUSSIAN_MAX_PASS_TAPS,
  exactGaussianDirectFits,
} from './gaussianPyramid';
import { gaussianHalfUnbounded } from './curveMath';
import { OpExecutor } from './executor';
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
    expect(gaussianAxisLevels(16, BIG)).toBe(1); // 16 / 2 = 8 fits
    expect(gaussianAxisLevels(16.1, BIG)).toBe(2); // needs a second halving
    expect(gaussianAxisLevels(40, BIG)).toBe(3); // 40 / 8 = 5
    expect(gaussianAxisLevels(80, BIG)).toBe(4); // 80 / 16 = 5
    expect(gaussianAxisLevels(300, BIG)).toBe(6); // 300 / 64 = 4.6875
  });

  it('is monotonic non-decreasing in sigma', () => {
    let prev = 0;
    for (let sigma = 0; sigma <= 400; sigma += 0.25) {
      const levels = gaussianAxisLevels(sigma, BIG);
      expect(levels).toBeGreaterThanOrEqual(prev);
      prev = levels;
    }
  });

  it('stops reducing once the padded halving can no longer shrink the axis', () => {
    expect(gaussianAxisLevels(300, GAUSSIAN_MIN_REDUCE_EXTENT - 1)).toBe(0);
    expect(gaussianAxisLevels(300, GAUSSIAN_MIN_REDUCE_EXTENT)).toBe(1);
    expect(gaussianAxisLevels(300, 9)).toBe(2); // 9 -> 7 -> 6
    expect(gaussianAxisLevels(300, 1)).toBe(0);
  });

  it('treats negative sigma as zero', () => {
    expect(gaussianAxisLevels(-50, BIG)).toBe(0);
  });
});

describe('gaussianPyramidPlan residual sigma', () => {
  it('conserves total variance across pyramid + residual FIR for every sigma up to 300', () => {
    for (let sigma = 0; sigma <= 300; sigma += 0.5) {
      const plan = gaussianPyramidPlan(sigma, sigma, BIG, BIG);
      expect(plan.residualSigmaX).toBeLessThanOrEqual(GAUSSIAN_DIRECT_SIGMA_MAX + 1e-9);
      expect(plan.residualSigmaY).toBeLessThanOrEqual(GAUSSIAN_DIRECT_SIGMA_MAX + 1e-9);
      const pyramidVar = plan.levelsX > 0 ? 0.5 * (4 ** plan.levelsX - 1) : 0;
      const residualVar = (plan.residualSigmaX * 2 ** plan.levelsX) ** 2;
      expect(pyramidVar + residualVar).toBeCloseTo(sigma * sigma, 6);
    }
  });

  it('keeps sigma <= 8 on the direct path (levels 0) and engages the pyramid above 8', () => {
    expect(gaussianPyramidPlan(8, 8, BIG, BIG).levels).toBe(0);
    expect(gaussianPyramidPlan(0, 0, BIG, BIG).levels).toBe(0);
    expect(gaussianPyramidPlan(8.5, 8.5, BIG, BIG).levels).toBe(1);
    expect(gaussianPyramidPlan(40, 40, BIG, BIG).levels).toBe(3);
  });
});

describe('gaussianPyramidPlan dimensions', () => {
  it('produces levels + 1 border-padded dimension entries, shrinking only reduced axes', () => {
    const plan = gaussianPyramidPlan(300, 300, 1024, 512);
    expect(plan.dims).toHaveLength(plan.levels + 1);
    expect(plan.dims[0]).toEqual({ width: 1024, height: 512 });

    let expectedW = 1024;
    let expectedH = 512;
    for (let i = 1; i < plan.dims.length; i += 1) {
      const prev = plan.dims[i - 1];
      const cur = plan.dims[i];
      if (i <= plan.levelsX) expectedW = paddedPyramidHalfExtent(expectedW);
      if (i <= plan.levelsY) expectedH = paddedPyramidHalfExtent(expectedH);
      expect(cur).toEqual({ width: expectedW, height: expectedH });
      expect(cur.width).toBeLessThan(prev.width);
      expect(cur.height).toBeLessThan(prev.height);
    }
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
    expect(plan.dims[plan.dims.length - 1].width).toBeLessThan(200);
  });

  it('drives level count from the larger axis for mixed sigmas', () => {
    const plan = gaussianPyramidPlan(300, 20, 4096, 4096);
    expect(plan.levelsX).toBe(6); // 300 / 64 <= 8
    expect(plan.levelsY).toBe(2); // 20 / 4 <= 8
    expect(plan.levels).toBe(6);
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

describe('exact export Gaussian tap budget', () => {
  const fits = (w: number, h: number, sx: number, sy: number) =>
    exactGaussianDirectFits(w, h, gaussianHalfUnbounded(sx), gaussianHalfUnbounded(sy));

  it('keeps small and moderate renders on the exact direct FIR', () => {
    expect(EXACT_GAUSSIAN_MAX_PASS_TAPS).toBeGreaterThanOrEqual(100_000_000);
    expect(fits(257, 193, 300, 300)).toBe(true); // 96.8M taps: the browser parity reference
    expect(fits(64, 64, 20, 20)).toBe(true);
    expect(fits(0, 0, 300, 300)).toBe(true);
  });

  it('sends a 24 MP large-sigma pass (tens of billions of taps) off the direct FIR', () => {
    expect(fits(6000, 4000, 250, 250)).toBe(false);
    expect(fits(6000, 4000, 250, 0)).toBe(false);
    expect(fits(6000, 4000, 0, 300)).toBe(false);
  });
});

describe('OpExecutor exact-mode Gaussian routing', () => {
  function routeHarness() {
    const calls: string[] = [];
    const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
      exactSpatialOps: true,
      applyGaussianBlurDirect: (_s: unknown, w: number, h: number, sx: number, sy: number, _p: boolean, _u: boolean, unbounded = false) => {
        calls.push(`direct:${String(w)}x${String(h)}:${String(sx)}x${String(sy)}:${unbounded ? 'exact' : 'live'}`);
        return {};
      },
      applyGaussianBlurPyramid: (_s: unknown, plan: { levels: number }) => {
        calls.push(`pyramid:${String(plan.levels)}`);
        return {};
      },
    }) as unknown as { applyGaussianBlur: (s: unknown, w: number, h: number, sx: number, sy: number) => unknown };
    return { calls, blur: (w: number, h: number, sx: number, sy: number) => executor.applyGaussianBlur({}, w, h, sx, sy) };
  }

  it('routes a 24 MP sigma 250 export through the pyramid and keeps small exports on the exact FIR', () => {
    const h = routeHarness();
    h.blur(6000, 4000, 250, 250);
    h.blur(257, 193, 300, 300);
    h.blur(6000, 4000, 2, 2);
    expect(h.calls).toEqual([
      'pyramid:5',
      'direct:257x193:300x300:exact',
      // Over budget at sigma 2 but below the pyramid threshold: the same direct FIR the live view runs
      // (gaussianHalf equals gaussianHalfUnbounded below sigma 24), so the pixels are unchanged.
      'direct:6000x4000:2x2:live',
    ]);
  });
});
