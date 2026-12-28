/**
 * How noisy a photo is, read from the photo itself. Separate from the kernel (pixelOps/photoDenoise.ts) because the page measures
 * the whole photo once, before it is split into worker bands; a band that measured only itself would clean to its own
 * strength and leave a seam.
 */
import type { RgbaImage } from './pixelOps/rgbaImage';

/** Brightness steps of a noise profile: 17 knots evenly spaced over Y = 0..1020. */
export const NOISE_KNOTS = 17;
export const KNOT_STEP = 1020 / (NOISE_KNOTS - 1);
const BLOCK = 8;
const BLOCK_PIXELS = BLOCK * BLOCK;
/** Degrees of freedom left after a plane is fitted to a block. */
const BLOCK_FREEDOM = BLOCK_PIXELS - 3;
const MAX_BLOCKS = 40_000;
/** Blocks a brightness step needs before its own reading counts. */
const MIN_BLOCKS = 24;
/** The flattest twentieth of the blocks speaks for the noise; the rest may hold texture. */
const FLAT_QUANTILE = 0.05;
/** A pure-noise block's variance at that quantile, as a share of its true variance (chi-square, 61 freedoms). */
const FLAT_QUANTILE_SHARE = 0.71;
/**
 * How far above the whole photo's noise one brightness may read, as a variance ratio. A brightness that occurs only on
 * edges or weave has no flat block, and its texture would otherwise pass for noise and be smoothed away.
 */
const KNOT_HEADROOM = 2.25;
/** Variance that rounding to whole bytes alone adds: 1/12 per byte, times the channel gain (6 in Y, 12 in colour). */
const ROUNDING_LUMA = 0.5;
const ROUNDING_CHROMA = 1;
/** Noise variance per brightness step: lightness (of Y) then colour (of 3Co² + Cg²), `NOISE_KNOTS` each. */
export type NoiseProfile = Float64Array;

/** Residual variance of one block around its best-fitting plane, summed over weighted squares of `values`. */
function planeResidual(values: Float64Array): number {
  let sum = 0, squares = 0, sx = 0, sy = 0;
  for (let i = 0; i < BLOCK_PIXELS; i += 1) {
    const v = values[i]!;
    sum += v; squares += v * v;
    sx += v * ((i % BLOCK) - 3.5); sy += v * (Math.floor(i / BLOCK) - 3.5);
  }
  // Each axis has sum of squares 64 * 5.25 = 336.
  const residual = squares - (sum * sum) / BLOCK_PIXELS - (sx * sx + sy * sy) / 336;
  return Math.max(0, residual) / BLOCK_FREEDOM;
}

/** Sum of squared steps to the next pixel, across and down, inside one block. */
function blockSteps(values: Float64Array): readonly [number, number] {
  let across = 0, down = 0;
  for (let i = 0; i < BLOCK_PIXELS; i += 1) {
    if (i % BLOCK < BLOCK - 1) across += (values[i + 1]! - values[i]!) ** 2;
    if (i < BLOCK_PIXELS - BLOCK) down += (values[i + BLOCK]! - values[i]!) ** 2;
  }
  return [across, down];
}

interface BlockReading { readonly variance: number; readonly across: number; readonly down: number }

/**
 * Pure-luma interquartile lag-1/lag-3 residual correlation check for photo-wide blurred 2D coarse weave (4:2:0-safe).
 * Called only when midtone luma reads above `GRAINY`, so clean and light-grain photos pay zero cost.
 */
function hasBlurredWeave(image: RgbaImage, across: number, down: number, step: number): boolean {
  const { width, data } = image;
  const y = new Float64Array(BLOCK_PIXELS), res = new Float64Array(BLOCK_PIXELS);
  const varied: { readonly normVar: number; readonly r1: number; readonly r3: number }[] = [];
  for (let by = 0; by < down; by += step) {
    blocks: for (let bx = 0; bx < across; bx += step) {
      let sum = 0, squares = 0, sx = 0, sy = 0;
      for (let i = 0; i < BLOCK_PIXELS; i += 1) {
        const p = ((by * BLOCK + (i >> 3)) * width + bx * BLOCK + (i & 7)) * 4;
        if (data[p + 3] === 0) continue blocks;
        const v = data[p]! + 2 * data[p + 1]! + data[p + 2]!;
        y[i] = v; sum += v; squares += v * v; sx += v * ((i & 7) - 3.5); sy += v * ((i >> 3) - 3.5);
      }
      const mean = sum / BLOCK_PIXELS, knot = Math.round(mean / KNOT_STEP);
      if (knot === 0 || knot === NOISE_KNOTS - 1) continue;
      const variance = Math.max(0, squares - (sum * sum) / BLOCK_PIXELS - (sx * sx + sy * sy) / 336) / BLOCK_FREEDOM;
      if (variance <= ROUNDING_LUMA / 2) continue;
      const gx = sx / 336, gy = sy / 336;
      for (let i = 0; i < BLOCK_PIXELS; i += 1) res[i] = y[i]! - (mean + gx * ((i & 7) - 3.5) + gy * ((i >> 3) - 3.5));
      let c1 = 0, c3 = 0;
      for (let r = 0; r < BLOCK; r += 1) {
        for (let c = 0; c < BLOCK; c += 1) {
          const a = res[r * BLOCK + c]!;
          if (c < 7) c1 += a * res[r * BLOCK + c + 1]!;
          if (r < 7) c1 += a * res[(r + 1) * BLOCK + c]!;
          if (c < 5) c3 += a * res[r * BLOCK + c + 3]!;
          if (r < 5) c3 += a * res[(r + 3) * BLOCK + c]!;
        }
      }
      const norm = variance * (BLOCK_FREEDOM / BLOCK_PIXELS);
      varied.push({ normVar: variance / noiseShape(knot), r1: c1 / (112 * norm), r3: c3 / (80 * norm) });
    }
  }
  if (varied.length < MIN_BLOCKS) return false;
  varied.sort((a, b) => a.normVar - b.normVar);
  const mid = varied.slice(Math.floor(varied.length * 0.25), Math.max(MIN_BLOCKS, Math.floor(varied.length * 0.75)));
  const meanR1 = mid.reduce((s, b) => s + b.r1, 0) / mid.length;
  const meanR3 = mid.reduce((s, b) => s + b.r3, 0) / mid.length;
  return meanR1 > 0.50 && meanR3 < -0.16;
}

/**
 * Noise variance of a group of blocks, from its flattest ones. Noise steps equally across and down; wood grain, ribs and
 * brushed metal do not, so a lopsided group is read at the level of its calmer direction.
 */
function groupLevel(blocks: readonly BlockReading[]): number {
  const sorted = [...blocks].sort((a, b) => a.variance - b.variance);
  const at = Math.min(sorted.length - 1, Math.floor(sorted.length * FLAT_QUANTILE));
  let across = 0, down = 0;
  for (const block of sorted.slice(0, Math.max(MIN_BLOCKS, at * 2))) { across += block.across; down += block.down; }
  const steepest = Math.max(across, down), even = steepest > 0 ? Math.min(across, down) / steepest : 1;
  return (sorted[at]!.variance / FLAT_QUANTILE_SHARE) * even;
}

/** Fills steps with no reading of their own from the nearest ones that have it. */
function fillKnots(knots: (number | null)[], fallback: number): number[] {
  return knots.map((value, index) => {
    if (value !== null) return value;
    let below = index, above = index;
    while (below >= 0 && knots[below] === null) below -= 1;
    while (above < knots.length && knots[above] === null) above += 1;
    const low = below >= 0 ? knots[below]! : null, high = above < knots.length ? knots[above]! : null;
    if (low === null && high === null) return fallback;
    if (low === null) return high!;
    if (high === null) return low;
    return low + ((high - low) * (index - below)) / (above - below);
  });
}

/** How sensor noise grows towards the dark once a photo is gamma encoded: variance relative to mid-bright. */
function noiseShape(knot: number): number {
  return (knot / (NOISE_KNOTS - 1) + 0.05) ** -0.7;
}

/**
 * How noisy the photo is at each brightness, from the flattest of up to 40,000 sampled 8 px blocks. Blocks without any
 * variation (a filled backdrop, areas a JPEG flattened) and clipped ones say nothing about the rest, so the photo's
 * overall level is read without them.
 */
export function measurePhotoNoise(image: RgbaImage): NoiseProfile {
  const { width, height, data } = image;
  const across = Math.floor(width / BLOCK), down = Math.floor(height / BLOCK);
  const profile = new Float64Array(NOISE_KNOTS * 2);
  if (across < 1 || down < 1) return profile;
  const step = Math.max(1, Math.ceil(Math.sqrt((across * down) / MAX_BLOCKS)));
  const luma: BlockReading[][] = Array.from({ length: NOISE_KNOTS }, () => []);
  const chroma: BlockReading[][] = Array.from({ length: NOISE_KNOTS }, () => []);
  const y = new Float64Array(BLOCK_PIXELS), co = new Float64Array(BLOCK_PIXELS), cg = new Float64Array(BLOCK_PIXELS);
  for (let by = 0; by < down; by += step) {
    blocks: for (let bx = 0; bx < across; bx += step) {
      let mean = 0;
      for (let i = 0; i < BLOCK_PIXELS; i += 1) {
        const p = ((by * BLOCK + Math.floor(i / BLOCK)) * width + bx * BLOCK + (i % BLOCK)) * 4;
        if (data[p + 3] === 0) continue blocks;
        const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
        y[i] = r + 2 * g + b; co[i] = r - b; cg[i] = 2 * g - r - b;
        mean += y[i]!;
      }
      const knot = Math.round(mean / BLOCK_PIXELS / KNOT_STEP);
      const [acrossY, downY] = blockSteps(y), [acrossO, downO] = blockSteps(co), [acrossG, downG] = blockSteps(cg);
      luma[knot]!.push({ variance: planeResidual(y), across: acrossY, down: downY });
      chroma[knot]!.push({
        variance: 3 * planeResidual(co) + planeResidual(cg), across: 3 * acrossO + acrossG, down: 3 * downO + downG,
      });
    }
  }
  const read = (bins: BlockReading[][], rounding: number): number[] => {
    const varied = bins.flatMap((list, knot) => {
      if (knot === 0 || knot === NOISE_KNOTS - 1) return [];
      return list.filter(block => block.variance > rounding / 2).map(block => ({ ...block, variance: block.variance / noiseShape(knot) }));
    });
    if (varied.length < MIN_BLOCKS) return bins.map(() => 0);
    const overall = groupLevel(varied);
    return fillKnots(bins.map(list => (list.length >= MIN_BLOCKS ? groupLevel(list) : null)), overall)
      .map((value, knot) => Math.max(0, Math.min(value, overall * noiseShape(knot) * KNOT_HEADROOM) - rounding));
  };
  const lumaKnots = read(luma, ROUNDING_LUMA);
  if (lumaKnots[(NOISE_KNOTS - 1) / 2]! > GRAINY && hasBlurredWeave(image, across, down, step)) {
    for (let k = 0; k < lumaKnots.length; k += 1) lumaKnots[k] = lumaKnots[k]! * 0.15;
  }
  profile.set(lumaKnots, 0);
  profile.set(read(chroma, ROUNDING_CHROMA), NOISE_KNOTS);
  return profile;
}

/** Tone noise in the middle tones, as a variance of Y, from which grain is plain to see: about three and a half steps of 255. */
const GRAINY = 14 ** 2;
/** Whether a photo is so grainy that a small patch cannot tell weave from noise any more. Fine texture alone stays below. */
export const isGrainyPhoto = (profile: NoiseProfile): boolean => profile[(NOISE_KNOTS - 1) / 2]! > GRAINY;

/** How wide noise reduction looks around: in strong grain a larger patch still tells weave from noise, and a wider search finds enough of its like. */
export function photoNoiseWindow(noise: string): Readonly<{ patchRadius: number; searchRadius: number }> {
  const profile = decodeNoiseProfile(noise);
  return profile && isGrainyPhoto(profile) ? { patchRadius: 4, searchRadius: 7 } : { patchRadius: 2, searchRadius: 5 };
}

/** The level of the calmest twentieth of the blocks, in middle tones, from which a photo asks for less grain, and how much more a quarter may hold, both as variances. */
const FLOOR = 7 ** 2, EVEN = 2.2;
/**
 * Whether grain lies over the whole photo. Weave, hair and leaves vary as much as grain does, but no two places alike, while
 * grain is an even floor under everything. None of twenty good photos passes for grainy, and of the same twenty with grain only
 * a woven cushion and a nearly black picture do not. `parts` are spread evenly over the photo.
 */
export function hasEvenGrain(parts: readonly RgbaImage[]): boolean {
  const levels: number[] = [], y = new Float64Array(BLOCK_PIXELS);
  for (const { width, height, data } of parts) for (let top = 0; top + BLOCK <= height; top += BLOCK) for (let left = 0; left + BLOCK <= width; left += BLOCK) {
    let mean = 0;
    for (let i = 0; i < BLOCK_PIXELS; i += 1) {
      const p = ((top + Math.floor(i / BLOCK)) * width + left + (i % BLOCK)) * 4;
      mean += (y[i] = data[p]! + 2 * data[p + 1]! + data[p + 2]!) / BLOCK_PIXELS;
    }
    const level = planeResidual(y), knot = mean / KNOT_STEP;
    if (knot > 0.5 && knot < NOISE_KNOTS - 1.5 && level > ROUNDING_LUMA / 2) levels.push(level / noiseShape(knot));
  }
  if (levels.length < MIN_BLOCKS * 4) return false;
  levels.sort((a, b) => a - b);
  const floor = levels[Math.floor(levels.length * FLAT_QUANTILE)]!;
  return floor > FLOOR && levels[Math.floor(levels.length / 4)]! < EVEN * floor;
}

/** A profile as the one scalar a filter request may carry. */
export function encodeNoiseProfile(profile: NoiseProfile): string {
  return Array.from(profile, value => value.toFixed(3)).join(',');
}

export function decodeNoiseProfile(text: string): NoiseProfile | null {
  const values = Float64Array.from(text.split(','), Number);
  return values.length === NOISE_KNOTS * 2 && values.every(value => Number.isFinite(value) && value >= 0) ? values : null;
}
