/** Generative carriers re-render the whole frame; colour drift measured where nothing was asked to change is removed under the edit. */
// measuredOnly: the fit passed but the caller asked for measurements alone.
// outOfBounds: ring-referenced Lab shift or residual exceeded the low-frequency exposure/white-balance envelope.
// localShift: uniform boundary ring exceeded the global envelope, so a bounded per-channel linear-light offset matched it.
// uniformBoundaryRefused: uniform boundary ring shifted too far or non-uniformly to blend without a visible rectangle.
// zoneWorse: the fit passed on the ring but moved zone pixels that already matched the photo (composePaidCarrierResult).
export const DRIFT_SKIP_CODE = Object.freeze({ applied: 0, noMask: 1, tooFewPixels: 2, noGain: 3, measuredOnly: 4, outOfBounds: 5, localShift: 6, uniformBoundaryRefused: 7, zoneWorse: 8 });
/** Low-frequency ring-referenced exposure/white-balance drift envelope admitted for automatic carrier correction. */
export const GENERATIVE_DRIFT_RING_LIMITS = Object.freeze({ maxDeltaL: 4.0, maxDeltaChroma: 3.0, maxAfterDeltaE: 2.5 });
/** Uniform-background fallback bounds: raw source ring p90 Lab spread, bounded local shift, and minimum edit area. */
const UNIFORM_RING_MAX_SPREAD_DELTA_E = 4.0, UNIFORM_RING_MAX_SHIFT_DELTA_E = 12.0, UNIFORM_RING_REFUSE_MAX_DELTA_E = 40.0, UNIFORM_RING_MIN_MASK_PIXELS = 64;
export interface GenerativeDriftCorrectionOptions {
  readonly apply?: boolean;
  /** Optional person masks (1 byte/pixel or 4 bytes/pixel RGBA); pixels inside any person mask are never calibrated or modified. */
  readonly personMasks?: readonly Uint8Array[];
  /** When true, calibrate strictly on the boundary ring around the mask without falling back to the whole frame. */
  readonly ringOnly?: boolean;
  /** Maximum median |ΔL*| on the calibration ring admitted as exposure drift. */
  readonly maxDeltaL?: number;
  /** Maximum median |Δa*| and |Δb*| on the calibration ring admitted as white-balance drift. */
  readonly maxDeltaChroma?: number;
  /** Maximum median ΔE remaining on the calibration ring after fitting; higher residuals indicate non-uniform change. */
  readonly maxAfterDeltaE?: number;
  /**
   * The edit paints something the photo did not hold, so its tones may be ones the ring never showed. Only then does the
   * correction fade towards black on a plain ring; removals, repairs and lighting keep the full fit at every tone.
   */
  readonly newContent?: boolean;
}
export interface GenerativeDriftCorrection {
  readonly pixels: Uint8Array;
  readonly measurements: Readonly<{ driftDeltaEOutsideBefore: number; driftDeltaEOutsideAfter: number; driftCalibrationPixels: number; driftSkipCode: number }>;
}

// Calibration lives in a ring just outside the mask; structural change there (misregistration, edits that leaked) is not drift.
const RING = 96, MIN_CALIBRATION_PIXELS = 5000, MIN_GAIN_DELTA_E = 0.5, STRUCTURE_DELTA_E = 12, STRUCTURE_PERCENTILE = 0.9;
// Fits compare local means taken in encoded sRGB, where codec and model softening preserve them (as detail restoration
// assumes), then linearised. Per-pixel regression on softened detail attenuates the gain (errors in the regressor),
// and linear-light means of sRGB-softened texture darken; either would read blur as drift.
const HIGH_PASS_RADIUS = 2, LOW_BAND_RADIUS = 4, MAX_FIT_SAMPLES = 200_000, IRLS_ITERATIONS = 12, HUBER = 1.345, MIN_CHANNEL_GAIN = 0.5, MAX_CHANNEL_GAIN = 2;
const toLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const linear = Float64Array.from({ length: 256 }, (_, value) => toLinear(value / 255));
function srgbByte(value: number): number {
  const bounded = Math.max(0, Math.min(1, value));
  return Math.round(255 * (bounded <= 0.0031308 ? bounded * 12.92 : 1.055 * bounded ** (1 / 2.4) - 0.055));
}
const labF = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
/** CIE Lab triple from linear-light RGB through D65 XYZ. */
function labTriple(values: ArrayLike<number>, at: number, out: Float64Array, dest: number): void {
  const r = values[at]!, g = values[at + 1]!, bl = values[at + 2]!;
  const fx = labF((0.4124564 * r + 0.3575761 * g + 0.1804375 * bl) / 0.95047);
  const fy = labF(0.2126729 * r + 0.7151522 * g + 0.072175 * bl);
  const fz = labF((0.0193339 * r + 0.119192 * g + 0.9503041 * bl) / 1.08883);
  out[dest] = 116 * fy - 16;
  out[dest + 1] = 500 * (fx - fy);
  out[dest + 2] = 200 * (fy - fz);
}
/** CIE76 distance between two linear-light triples, through D65 XYZ. */
function deltaE(a: ArrayLike<number>, at: number, b: ArrayLike<number>, bt: number): number {
  const pair = new Float64Array(6);
  labTriple(a, at, pair, 0);
  labTriple(b, bt, pair, 3);
  return Math.hypot(pair[0]! - pair[3]!, pair[1]! - pair[4]!, pair[2]! - pair[5]!);
}
const linearPixel = (bytes: Uint8Array, offset: number, out: Float64Array, at: number) => { out[at] = linear[bytes[offset]!]!; out[at + 1] = linear[bytes[offset + 1]!]!; out[at + 2] = linear[bytes[offset + 2]!]!; };
function quantile(values: Float64Array, q: number): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}
const rounded = (value: number) => Math.round(value * 100) / 100;
function result(pixels: Uint8Array, before: number, after: number, calibration: number, skip: number): GenerativeDriftCorrection {
  return { pixels, measurements: Object.freeze({ driftDeltaEOutsideBefore: rounded(before), driftDeltaEOutsideAfter: rounded(after), driftCalibrationPixels: calibration, driftSkipCode: skip }) };
}
/** Chebyshev dilation through separable running counts; O(pixels) for any radius. */
function dilate(inside: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const across = new Uint8Array(inside.length), output = new Uint8Array(inside.length);
  const pass = (read: Uint8Array, write: Uint8Array, lines: number, length: number, at: (line: number, index: number) => number) => {
    for (let line = 0; line < lines; line++) {
      let count = 0;
      for (let index = 0; index < Math.min(radius, length); index++) count += read[at(line, index)]!;
      for (let index = 0; index < length; index++) {
        if (index + radius < length) count += read[at(line, index + radius)]!;
        if (index - radius - 1 >= 0) count -= read[at(line, index - radius - 1)]!;
        write[at(line, index)] = count > 0 ? 1 : 0;
      }
    }
  };
  pass(inside, across, height, width, (y, x) => y * width + x);
  pass(across, output, width, height, (x, y) => y * width + x);
  return output;
}
/** Luminance minus its box mean; misregistered or altered texture differs here even when the local mean agrees. */
function highPass(bytes: Uint8Array, width: number, height: number): Float32Array {
  const luma = new Float64Array(width * height), sum = new Float64Array((width + 1) * (height + 1)), output = new Float32Array(width * height);
  for (let index = 0; index < luma.length; index++) luma[index] = 0.2126 * linear[bytes[index * 4]!]! + 0.7152 * linear[bytes[index * 4 + 1]!]! + 0.0722 * linear[bytes[index * 4 + 2]!]!;
  for (let y = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++) { row += luma[y * width + x]!; sum[(y + 1) * (width + 1) + x + 1] = sum[y * (width + 1) + x + 1]! + row; }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - HIGH_PASS_RADIUS), x1 = Math.min(width, x + HIGH_PASS_RADIUS + 1), y0 = Math.max(0, y - HIGH_PASS_RADIUS), y1 = Math.min(height, y + HIGH_PASS_RADIUS + 1);
    const box = sum[y1 * (width + 1) + x1]! - sum[y0 * (width + 1) + x1]! - sum[y1 * (width + 1) + x0]! + sum[y0 * (width + 1) + x0]!;
    output[y * width + x] = luma[y * width + x]! - box / ((x1 - x0) * (y1 - y0));
  }
  return output;
}
/** Linearised encoded-sRGB box means over source-opaque pixels at the given pixel indices, three channels each. */
function lowBand(bytes: Uint8Array, source: Uint8Array, width: number, height: number, indices: readonly number[]): Float64Array {
  const stride = width + 1, sum = new Float64Array(stride * (height + 1)), count = new Float64Array(sum.length), output = new Float64Array(indices.length * 3);
  for (let y = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++) { row += Number(source[(y * width + x) * 4 + 3] !== 0); count[(y + 1) * stride + x + 1] = count[y * stride + x + 1]! + row; }
  const box = (table: Float64Array, x: number, y: number) => {
    const x0 = Math.max(0, x - LOW_BAND_RADIUS), x1 = Math.min(width, x + LOW_BAND_RADIUS + 1), y0 = Math.max(0, y - LOW_BAND_RADIUS), y1 = Math.min(height, y + LOW_BAND_RADIUS + 1);
    return table[y1 * stride + x1]! - table[y0 * stride + x1]! - table[y1 * stride + x0]! + table[y0 * stride + x0]!;
  };
  for (let channel = 0; channel < 3; channel++) {
    for (let y = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++) { const offset = (y * width + x) * 4; row += source[offset + 3] !== 0 ? bytes[offset + channel]! / 255 : 0; sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1]! + row; }
    indices.forEach((index, at) => { const x = index % width, y = (index - x) / width; output[at * 3 + channel] = toLinear(box(sum, x, y) / box(count, x, y)); });
  }
  return output;
}
/** Huber IRLS of candidate = gain * source + offset in linear light; a flat calibration set only identifies the offset. */
function fitChannel(x: Float64Array, y: Float64Array): readonly [number, number] {
  const weights = new Float64Array(x.length).fill(1), residual = new Float64Array(x.length);
  let gain = 1, offset = 0;
  for (let iteration = 0; iteration < IRLS_ITERATIONS; iteration++) {
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let index = 0; index < x.length; index++) { const w = weights[index]!, xi = x[index]!, yi = y[index]!; sw += w; sx += w * xi; sy += w * yi; sxx += w * xi * xi; sxy += w * xi * yi; }
    const determinant = sw * sxx - sx * sx;
    if (determinant > 1e-9 * sw * sw) { gain = (sw * sxy - sx * sy) / determinant; offset = (sy - gain * sx) / sw; }
    else { gain = 1; offset = (sy - sx) / sw; }
    for (let index = 0; index < x.length; index++) residual[index] = Math.abs(y[index]! - gain * x[index]! - offset);
    const scale = 1.4826 * quantile(residual, 0.5);
    if (scale < 1e-6) break;
    for (let index = 0; index < x.length; index++) weights[index] = residual[index]! <= HUBER * scale ? 1 : HUBER * scale / residual[index]!;
  }
  return [gain, offset];
}

/** Encoded-sRGB range the ring's tones may span, in every channel, and still count as a plain or softly graded backdrop. */
const PLAIN_RING_MAX_LEVELS = 48;
/** True when the ring's local means stay within a narrow band in all three channels, so a fit there says nothing about far tones. */
function isPlainRing(sourceBand: Float64Array): boolean {
  for (let channel = 0; channel < 3; channel++) {
    const tones = sourceBand.filter((_, at) => at % 3 === channel);
    // 1st to 99th percentile: a ring where even a small part shows dark tones is evidence for them, and keeps the full fit.
    if (srgbByte(quantile(tones, 0.99)) - srgbByte(quantile(tones, 0.01)) >= PLAIN_RING_MAX_LEVELS) return false;
  }
  return true;
}
/**
 * The correction `fitted` (linear light), trusted only down to `darkest`, the darkest reply tone the ring showed. Below
 * it the correction shrinks in proportion to the tone, so it reaches nothing at black and meets the fit at `darkest`.
 */
function fadeTowardsBlack(fitted: (value: number) => number, darkest: number): (value: number) => number {
  const ratio = darkest > 0 ? Math.max(0, fitted(darkest)) / darkest : 1;
  return value => value < darkest ? value * ratio : fitted(value);
}

/** True when the raw source pixels on the calibration ring form a uniform backdrop (not fine stripes blurred by lowBand). */
function isUniformSourceRing(source: Uint8Array, samples: readonly number[]): boolean {
  const count = samples.length;
  if (count === 0) return false;
  const L = new Float64Array(count), a = new Float64Array(count), b = new Float64Array(count), rgb = new Float64Array(3), triple = new Float64Array(3);
  for (let at = 0; at < count; at++) {
    linearPixel(source, samples[at]! * 4, rgb, 0);
    labTriple(rgb, 0, triple, 0);
    L[at] = triple[0]!; a[at] = triple[1]!; b[at] = triple[2]!;
  }
  const medL = quantile(L, 0.5), medA = quantile(a, 0.5), medB = quantile(b, 0.5);
  const spread = new Float64Array(count);
  for (let at = 0; at < count; at++) spread[at] = Math.hypot(L[at]! - medL, a[at]! - medA, b[at]! - medB);
  return quantile(spread, 0.9) <= UNIFORM_RING_MAX_SPREAD_DELTA_E;
}

/**
 * Pixels with mask alpha 0 and source alpha above 0 are calibration evidence: the carrier was told not to change
 * them, so their difference from the source is model and transport drift. A robust per-channel linear-light gain
 * and offset fitted there on local means is inverted only where mask and source alpha are both nonzero and outside
 * any person mask; every other byte stays the candidate's. For new content on a plain or softly graded ring the fit is not extended to
 * tones darker than the ring showed: there the correction fades to nothing at black.
 * Skips leave the candidate unchanged: no mask (1), too few
 * calibration pixels after structural exclusion (2; the drift reported is then the pool's, over pool pixels farther
 * than the 9x9 local mean's reach from the mask, when the mask has at least 64 pixels and at least 5000 such pool
 * pixels remain, else the agreeing pixels'), a fit that does not
 * lower the calibration median local-mean deltaE by 0.5 (3), apply: false (4), or a shift outside the low-frequency
 * exposure/white-balance envelope (5).
 * When the boundary ring is a uniform background and global calibration skips, a bounded per-channel linear-light
 * offset matches the ring (6), or the candidate is flagged uniformBoundaryRefused (7) so an uncorrected rectangle is
 * never pasted onto a uniform backdrop. After failed calibration, 7 is not returned when at least 5000 pool pixels
 * beyond the 9x9 local mean's reach from the mask agree within maxAfterDeltaE; skip 2 then reports their drift.
 */
export function correctGenerativeDrift(source: Uint8Array, candidate: Uint8Array, mask: Uint8Array | null, width: number, height: number, options: GenerativeDriftCorrectionOptions = {}): GenerativeDriftCorrection {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || source.length !== width * height * 4 || candidate.length !== source.length || mask !== null && mask.length !== source.length) throw new Error('Generative drift correction dimensions are invalid.');
  const output = new Uint8Array(candidate);
  if (mask === null) return result(output, 0, 0, 0, DRIFT_SKIP_CODE.noMask);
  const pixels = width * height, inside = new Uint8Array(pixels);
  let maskPixels = 0;
  for (let index = 0; index < pixels; index++) {
    if (mask[index * 4 + 3] !== 0) { inside[index] = 1; maskPixels += 1; }
  }
  let protectedPerson: Uint8Array | null = null;
  if (options.personMasks && options.personMasks.length > 0) {
    protectedPerson = new Uint8Array(pixels);
    for (const personMask of options.personMasks) {
      if (personMask.length === pixels) {
        for (let index = 0; index < pixels; index++) if (personMask[index] !== 0) protectedPerson[index] = 1;
      } else if (personMask.length === pixels * 4) {
        for (let index = 0; index < pixels; index++) if (personMask[index * 4 + 3] !== 0) protectedPerson[index] = 1;
      } else {
        throw new Error('Generative drift correction dimensions are invalid.');
      }
    }
  }
  const near = dilate(inside, width, height, RING);
  const sourceDetail = highPass(source, width, height), candidateDetail = highPass(candidate, width, height);
  const calibrate = (pooled: (index: number) => boolean) => {
    const pool: number[] = [];
    for (let index = 0; index < pixels; index++) {
      if (inside[index] === 0 && source[index * 4 + 3] !== 0 && (!protectedPerson || protectedPerson[index] === 0) && pooled(index)) pool.push(index);
    }
    const structure = Float64Array.from(pool, index => Math.abs(candidateDetail[index]! - sourceDetail[index]!));
    const limit = quantile(structure, STRUCTURE_PERCENTILE), kept: number[] = [], pair = new Float64Array(6);
    pool.forEach((index, at) => {
      if (structure[at]! > limit) return;
      linearPixel(source, index * 4, pair, 0); linearPixel(candidate, index * 4, pair, 3);
      if (deltaE(pair, 0, pair, 3) <= STRUCTURE_DELTA_E) kept.push(index);
    });
    return { pool, kept };
  };
  let calibrated = calibrate(index => near[index] !== 0);
  if (calibrated.kept.length < MIN_CALIBRATION_PIXELS && !options.ringOnly) calibrated = calibrate(() => true);
  const { pool, kept } = calibrated;
  const maxAfter = options.maxAfterDeltaE ?? GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE;
  const stride = Math.max(1, Math.ceil(kept.length / MAX_FIT_SAMPLES)), samples = kept.filter((_, at) => at % stride === 0);
  const sourceBand = lowBand(source, source, width, height, samples), candidateBand = lowBand(candidate, source, width, height, samples);
  const distances = Float64Array.from(samples, (_, at) => deltaE(sourceBand, at * 3, candidateBand, at * 3)), before = quantile(distances, 0.5), p90Before = quantile(distances, 0.9);
  if (kept.length < MIN_CALIBRATION_PIXELS) {
    // Calibration failed, so the agreeing pixels (`kept`, empty when the carrier recoloured or reframed the whole
    // surround) cannot stand for the drift: report the median local-mean deltaE over the whole calibration pool.
    // Only when the pool is a real ring (the uniform refusal's own preconditions): a tiny mask or a short collar has
    // 9x9 local means that reach into the edited mask interior, so there the pool would report the edit as drift.
    if (maskPixels < UNIFORM_RING_MIN_MASK_PIXELS || pool.length < MIN_CALIBRATION_PIXELS) return result(output, before, before, kept.length, DRIFT_SKIP_CODE.tooFewPixels);
    const poolStride = Math.max(1, Math.ceil(pool.length / MAX_FIT_SAMPLES));
    const poolSamples = pool.filter((_, at) => at % poolStride === 0);
    // The reported drift reads only pool pixels whose 9x9 local mean holds no mask pixel: a thin collar around a large
    // mask can hold 5000 pixels that all see the edit. Too few such pixels gives null, and main's value is kept.
    const farDrift = (): number | null => {
      const touchesMask = dilate(inside, width, height, LOW_BAND_RADIUS);
      const far = pool.filter(index => touchesMask[index] === 0);
      if (far.length < MIN_CALIBRATION_PIXELS) return null;
      const farStride = Math.max(1, Math.ceil(far.length / MAX_FIT_SAMPLES));
      const farSamples = far.filter((_, at) => at % farStride === 0);
      const farSource = lowBand(source, source, width, height, farSamples), farCandidate = lowBand(candidate, source, width, height, farSamples);
      return quantile(Float64Array.from(farSamples, (_, at) => deltaE(farSource, at * 3, farCandidate, at * 3)), 0.5);
    };
    let farBefore = undefined as number | null | undefined;
    // The pooled drift feeds only the uniform refusal, so a non-uniform ring skips computing it.
    if (isUniformSourceRing(source, poolSamples)) {
      const poolSource = lowBand(source, source, width, height, poolSamples), poolCandidate = lowBand(candidate, source, width, height, poolSamples);
      const poolBefore = quantile(Float64Array.from(poolSamples, (_, at) => deltaE(poolSource, at * 3, poolCandidate, at * 3)), 0.5);
      if (poolBefore > maxAfter && poolBefore <= UNIFORM_RING_REFUSE_MAX_DELTA_E) {
        // The pool's median can be the edit bleeding into the collar's local means. The refusal stands unless at least
        // 5000 pool pixels beyond the local mean's reach agree within maxAfter; too few such pixels keeps the refusal.
        farBefore = farDrift();
        if (farBefore === null || farBefore > maxAfter) return result(output, poolBefore, poolBefore, kept.length, DRIFT_SKIP_CODE.uniformBoundaryRefused);
      }
    }
    if (farBefore === undefined) farBefore = farDrift();
    if (farBefore === null) return result(output, before, before, kept.length, DRIFT_SKIP_CODE.tooFewPixels);
    return result(output, farBefore, farBefore, kept.length, DRIFT_SKIP_CODE.tooFewPixels);
  }

  const uniformFallback = (): GenerativeDriftCorrection | null => {
    if (!isUniformSourceRing(source, samples)) return null;
    const offsets = [0, 0, 0];
    const corrected = new Float64Array(candidateBand.length);
    for (let channel = 0; channel < 3; channel++) {
      const diffs = Float64Array.from(samples, (_, at) => candidateBand[at * 3 + channel]! - sourceBand[at * 3 + channel]!);
      const offset = quantile(diffs, 0.5);
      offsets[channel] = offset;
      for (let at = 0; at < samples.length; at++) corrected[at * 3 + channel] = Math.max(0, Math.min(1, candidateBand[at * 3 + channel]! - offset));
    }
    const residuals = Float64Array.from(samples, (_, at) => deltaE(sourceBand, at * 3, corrected, at * 3));
    const localAfter = quantile(residuals, 0.5), p90After = quantile(residuals, 0.9);
    if (before <= UNIFORM_RING_MAX_SHIFT_DELTA_E && before - localAfter >= MIN_GAIN_DELTA_E && localAfter <= maxAfter && p90After <= Math.max(maxAfter * 1.5, 3.5)) {
      if (options.apply === false) return result(output, before, localAfter, kept.length, DRIFT_SKIP_CODE.measuredOnly);
      const lookup = new Uint8Array(3 * 256);
      for (let channel = 0; channel < 3; channel++) {
        // The ring passed as uniform on its 90th percentile, so its 10th percentile is the darkest tone that vouches for the offset.
        const darkest = quantile(candidateBand.filter((_, at) => at % 3 === channel), 0.1);
        const shifted = (value: number) => value - offsets[channel]!;
        const correct = options.newContent ? fadeTowardsBlack(shifted, darkest) : shifted;
        for (let value = 0; value < 256; value++) lookup[channel * 256 + value] = srgbByte(correct(linear[value]!));
      }
      for (let index = 0; index < pixels; index++) {
        if (inside[index] === 0 || source[index * 4 + 3] === 0 || (protectedPerson && protectedPerson[index] !== 0)) continue;
        for (let channel = 0; channel < 3; channel++) output[index * 4 + channel] = lookup[channel * 256 + candidate[index * 4 + channel]!]!;
      }
      return result(output, before, localAfter, kept.length, DRIFT_SKIP_CODE.localShift);
    }
    return Math.max(before, p90Before) > maxAfter ? result(output, Math.max(before, p90Before), Math.max(localAfter, p90After), kept.length, DRIFT_SKIP_CODE.uniformBoundaryRefused) : null;
  };

  if (options.maxDeltaL !== undefined || options.maxDeltaChroma !== undefined) {
    const dL = new Float64Array(samples.length), da = new Float64Array(samples.length), db = new Float64Array(samples.length);
    const labPair = new Float64Array(6);
    for (let at = 0; at < samples.length; at++) {
      labTriple(sourceBand, at * 3, labPair, 0);
      labTriple(candidateBand, at * 3, labPair, 3);
      dL[at] = labPair[3]! - labPair[0]!;
      da[at] = labPair[4]! - labPair[1]!;
      db[at] = labPair[5]! - labPair[2]!;
    }
    const medDL = Math.abs(quantile(dL, 0.5)), medDa = Math.abs(quantile(da, 0.5)), medDb = Math.abs(quantile(db, 0.5));
    if ((options.maxDeltaL !== undefined && medDL > options.maxDeltaL)
      || (options.maxDeltaChroma !== undefined && (medDa > options.maxDeltaChroma || medDb > options.maxDeltaChroma))) {
      return uniformFallback() ?? result(output, before, before, kept.length, DRIFT_SKIP_CODE.outOfBounds);
    }
  }

  const lookup = new Uint8Array(3 * 256), corrected = new Float64Array(candidateBand.length), fades = options.newContent === true && isPlainRing(sourceBand);
  for (let channel = 0; channel < 3; channel++) {
    const x = Float64Array.from(samples, (_, at) => sourceBand[at * 3 + channel]!), y = Float64Array.from(samples, (_, at) => candidateBand[at * 3 + channel]!);
    const [gain, offset] = fitChannel(x, y);
    if (!(gain >= MIN_CHANNEL_GAIN && gain <= MAX_CHANNEL_GAIN)) return uniformFallback() ?? result(output, before, before, kept.length, DRIFT_SKIP_CODE.noGain);
    const fitted = (value: number) => (value - offset) / gain;
    const correct = fades ? fadeTowardsBlack(fitted, quantile(y, 0.01)) : fitted;
    for (let value = 0; value < 256; value++) lookup[channel * 256 + value] = srgbByte(correct(linear[value]!));
    for (let at = 0; at < samples.length; at++) corrected[at * 3 + channel] = (y[at]! - offset) / gain;
  }
  const after = quantile(Float64Array.from(samples, (_, at) => deltaE(sourceBand, at * 3, corrected, at * 3)), 0.5);
  if (before - after < MIN_GAIN_DELTA_E) {
    if (Math.max(before, p90Before) > maxAfter) {
      const fallback = uniformFallback();
      if (fallback) return fallback;
    }
    return result(output, before, before, kept.length, DRIFT_SKIP_CODE.noGain);
  }
  if (options.maxAfterDeltaE !== undefined && after > options.maxAfterDeltaE) {
    return uniformFallback() ?? result(output, before, before, kept.length, DRIFT_SKIP_CODE.outOfBounds);
  }
  if (options.apply === false) return result(output, before, after, kept.length, DRIFT_SKIP_CODE.measuredOnly);
  for (let index = 0; index < pixels; index++) {
    if (inside[index] === 0 || source[index * 4 + 3] === 0 || (protectedPerson && protectedPerson[index] !== 0)) continue;
    for (let channel = 0; channel < 3; channel++) output[index * 4 + channel] = lookup[channel * 256 + candidate[index * 4 + channel]!]!;
  }
  return result(output, before, after, kept.length, DRIFT_SKIP_CODE.applied);
}
