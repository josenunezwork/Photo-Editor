// Pyramid planning for large-sigma Gaussian blur.
//
// Direct separable FIR Gaussian (GIMP_ALGORITHMS.md §4.1, `ceil(sigma * 6.5)` taps) runs at full
// resolution while sigma <= GAUSSIAN_DIRECT_SIGMA_MAX (half <= 25, <= 51 taps per axis). Above
// that threshold, each reduced axis steps through a 1-texel border-padded [1, 3, 3, 1]/8 binomial
// downsample and matching Chaikin [3, 1]/4 bilinear upsample. Each pyramid step contributes 1.5
// parent-grid px^2 of variance (0.75 from downsample + 0.75 from upsample), summing across L
// steps to `0.5 * (4^L - 1)` full-resolution px^2; subtracting that variance from `sigma^2` keeps
// the composite impulse response within 1/255 of the exact full-resolution Gaussian everywhere,
// including clamped borders and alpha cutouts. Export runs the exact FIR path within a tap budget.
//
// Pure CPU functions keep level selection, border-padded dimensions, and variance compensation
// directly unit-testable. Axes are planned independently so anisotropic blurs never blur or
// shrink an unblurred axis.

// Largest sigma handled directly at full resolution; larger radii step into the padded pyramid.
export const GAUSSIAN_DIRECT_SIGMA_MAX = 8;

/**
 * Most texture fetches one exact export pass may run (width * height * kernel taps). A 24 MP
 * export at sigma 250 would be ~39 billion per pass and can trip the GPU watchdog; past this
 * budget export takes the live-view route, whose pyramid stays within 1/255 of the exact FIR.
 */
export const EXACT_GAUSSIAN_MAX_PASS_TAPS = 250_000_000;

/** Whether both exact direct FIR passes (half-widths from `gaussianHalfUnbounded`) fit the export budget. */
export function exactGaussianDirectFits(width: number, height: number, halfX: number, halfY: number): boolean {
  const pixels = Math.max(0, width) * Math.max(0, height);
  const taps = (half: number) => (half > 0 ? 2 * half + 1 : 0);
  return pixels * Math.max(taps(halfX), taps(halfY)) <= EXACT_GAUSSIAN_MAX_PASS_TAPS;
}

// Smallest axis extent that shrinks strictly under `paddedHalfExtent(n) = ceil((n + 1) / 2) + 2`.
export const GAUSSIAN_MIN_REDUCE_EXTENT = 7;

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
  /** Variance-compensated residual std-dev at the coarsest level, in reduced-grid pixels. */
  readonly residualSigmaX: number;
  readonly residualSigmaY: number;
  /**
   * Dimensions at each pyramid step: dims[0] is full resolution, dims[levels] is the smallest
   * (where the residual FIR Gaussian runs). Length is levels + 1. Reduced axes include a 1-texel
   * clamped border pad on each side so CLAMP_TO_EDGE matches the full-resolution abyss.
   */
  readonly dims: readonly PyramidLevelDims[];
}

/** Child extent for one border-padded binomial halving step. */
export function paddedPyramidHalfExtent(extent: number): number {
  return Math.ceil((extent + 1) / 2) + 2;
}

function maxAxisReductions(extent: number): number {
  let cur = Math.max(1, Math.floor(extent));
  let steps = 0;

  while (cur >= GAUSSIAN_MIN_REDUCE_EXTENT) {
    cur = paddedPyramidHalfExtent(cur);
    steps += 1;
  }

  return steps;
}

function compensatedResidualSigma(sigma: number, axisLevels: number): number {
  if (axisLevels <= 0) {
    return sigma;
  }

  const pyramidVariance = 0.5 * (4 ** axisLevels - 1);
  return Math.sqrt(Math.max(0, sigma * sigma - pyramidVariance)) / 2 ** axisLevels;
}

/**
 * Number of power-of-two downsample steps for a single axis: the smallest k >= 0 such that
 * sigma / 2^k <= GAUSSIAN_DIRECT_SIGMA_MAX, capped so every step strictly shrinks the padded axis.
 * Returns 0 for sigma <= GAUSSIAN_DIRECT_SIGMA_MAX (direct FIR path, unchanged behavior).
 */
export function gaussianAxisLevels(sigma: number, extent: number): number {
  const s = Math.max(0, sigma);

  if (!(s > GAUSSIAN_DIRECT_SIGMA_MAX)) {
    return 0;
  }

  const bySigma = Math.ceil(Math.log2(s / GAUSSIAN_DIRECT_SIGMA_MAX));
  const byExtent = maxAxisReductions(extent);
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
      w = paddedPyramidHalfExtent(w);
    }
    if (level < levelsY) {
      h = paddedPyramidHalfExtent(h);
    }
    dims.push({ width: w, height: h });
  }

  return {
    levels,
    levelsX,
    levelsY,
    residualSigmaX: compensatedResidualSigma(sx, levelsX),
    residualSigmaY: compensatedResidualSigma(sy, levelsY),
    dims,
  };
}
