// Pyramid planning for large-sigma Gaussian blur.
//
// The separable FIR Gaussian (gaussianFragmentShader / gaussianHalf in executor.ts)
// stays faithful to GEGL's `ceil(sigma * 6.5)` kernel only while the kernel fits under
// the shader's tap cap (half <= 160, i.e. sigma up to ~49). To support arbitrarily large
// sigma without truncating the kernel, we wrap the FIR path in a classic image pyramid:
// downsample by powers of two until the residual sigma' = sigma / 2^k drops to a size the
// FIR path handles exactly, run the FIR Gaussian there, then upsample back with bilinear
// passes. The residual Gaussian at the reduced resolution smooths away any pyramid
// blockiness, and the bilinear upsample keeps the result smooth.
//
// These are pure functions (no GL) so the level-selection / dimension math is unit-testable
// on the CPU. Each axis is planned independently so an anisotropic blur (e.g. huge X, zero Y)
// only reduces the axis that needs it and never introduces cross-axis blur.

// Largest sigma the direct separable FIR path handles with a full (untruncated) kernel.
// Chosen to equal the historical UI cap so that sigma <= 40 keeps taking the exact same
// direct code path (bit-stable) and only sigma > 40 engages the pyramid.
export const GAUSSIAN_DIRECT_SIGMA_MAX = 40;

export interface PyramidLevelDims {
  readonly width: number;
  readonly height: number;
}

export interface GaussianPyramidPlan {
  /** Total number of downsample/upsample steps (max of the two per-axis level counts). */
  readonly levels: number;
  /** Downsample steps applied to the X axis (halvings of width). */
  readonly levelsX: number;
  /** Downsample steps applied to the Y axis (halvings of height). */
  readonly levelsY: number;
  /** Residual std-dev the FIR pass runs at, in reduced-resolution pixels. <= GAUSSIAN_DIRECT_SIGMA_MAX. */
  readonly residualSigmaX: number;
  readonly residualSigmaY: number;
  /**
   * Dimensions at each pyramid step: dims[0] is full resolution, dims[levels] is the smallest
   * (where the residual FIR Gaussian runs). Length is levels + 1. Consecutive entries differ by
   * a factor of two on whichever axis is still being reduced at that step.
   */
  readonly dims: readonly PyramidLevelDims[];
}

/**
 * Number of power-of-two downsample steps for a single axis: the smallest k >= 0 such that
 * sigma / 2^k <= GAUSSIAN_DIRECT_SIGMA_MAX, capped so the reduced extent never drops below 1px.
 * Returns 0 for sigma <= GAUSSIAN_DIRECT_SIGMA_MAX (direct FIR path, unchanged behavior).
 */
export function gaussianAxisLevels(sigma: number, extent: number): number {
  const s = Math.max(0, sigma);

  if (!(s > GAUSSIAN_DIRECT_SIGMA_MAX)) {
    return 0;
  }

  const bySigma = Math.ceil(Math.log2(s / GAUSSIAN_DIRECT_SIGMA_MAX));
  // extent may be 1 (log2(1) = 0) for a degenerate axis; never produce a zero-size level.
  const byExtent = Math.floor(Math.log2(Math.max(1, extent)));
  return Math.max(0, Math.min(bySigma, byExtent));
}

/** Convenience: the level count that would drive a square/uniform reduction. */
export function gaussianPyramidLevels(sigma: number, width: number, height: number): number {
  return gaussianAxisLevels(sigma, Math.min(width, height));
}

/**
 * Build the full pyramid plan for a (possibly anisotropic) Gaussian blur. `levels === 0` means
 * the caller should use the direct FIR path (sigma small enough on both axes).
 */
export function gaussianPyramidPlan(
  sigmaX: number,
  sigmaY: number,
  width: number,
  height: number,
): GaussianPyramidPlan {
  const sx = Math.max(0, sigmaX);
  const sy = Math.max(0, sigmaY);
  const levelsX = gaussianAxisLevels(sx, width);
  const levelsY = gaussianAxisLevels(sy, height);
  const levels = Math.max(levelsX, levelsY);

  const dims: PyramidLevelDims[] = [{ width, height }];
  let w = width;
  let h = height;

  for (let level = 0; level < levels; level += 1) {
    if (level < levelsX) {
      w = Math.max(1, Math.floor(w / 2));
    }
    if (level < levelsY) {
      h = Math.max(1, Math.floor(h / 2));
    }
    dims.push({ width: w, height: h });
  }

  return {
    levels,
    levelsX,
    levelsY,
    residualSigmaX: sx / 2 ** levelsX,
    residualSigmaY: sy / 2 ** levelsY,
    dims,
  };
}
