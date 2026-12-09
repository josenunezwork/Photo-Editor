import { applyExteriorRingGrain, type ExteriorGrainResult } from '@/lib/automation/generalImage/detailTransfer';
import { generalImageFlatFillIntentOf } from '@/lib/automation/generalImage/flatFillIntent';
import type { PhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { inwardFeatherWeights, PIXEL_LOCK_INWARD_FEATHER_PX } from '@/lib/automation/generalImage/pixelLock';

/** Generative re-rendering softens detail it was never asked to edit; source detail returns wherever no structural change is measured. */
export const GENERATIVE_DETAIL_RESTORATION_VERSION = 3;
export type DetailRestorationIntent = 'removal' | 'uniform-fill' | 'recolor' | 'relight' | 'tone' | 'structural';
export interface GenerativeDetailRestorationOptions {
  readonly prompt?: string;
  readonly intent?: DetailRestorationIntent;
  readonly physics?: Pick<PhotoPhysicsProfile, 'sigmaFlat'>;
  readonly grainSeed?: number;
  /** Defer exterior ring grain to a post-feather pass (`inwardFeatherPx: 0`) so feathering does not damp boundary grain. */
  readonly skipGrain?: boolean;
}
export interface GenerativeDetailRestoration {
  readonly pixels: Uint8Array;
  readonly measurements: Readonly<{ detailRestorationVersion: number; detailSourceFraction: number; detailCandidateFraction: number }>;
  readonly grain?: ExteriorGrainResult;
  readonly grainEligible?: boolean;
  readonly generatedWeight?: Float32Array;
}

const MIN_ACTIVE_PIXELS = 1024;
const NOISE = (3 / 255) ** 2;
// OKLab distances: below TONE the low band is codec/model drift; above CHANGE it is a structural edit.
const TONE_LOW = 0.01, TONE_HIGH = 0.025, CHANGE_LOW = 0.035, CHANGE_HIGH = 0.07;
const GRAIN_MIN_GEN_PIXELS = 16;
const toLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const linear = Float64Array.from({ length: 256 }, (_, value) => toLinear(value / 255));
function srgbByte(value: number): number {
  const bounded = Math.max(0, Math.min(1, value));
  return Math.round(255 * (bounded <= 0.0031308 ? bounded * 12.92 : 1.055 * bounded ** (1 / 2.4) - 0.055));
}
function smoothstep(low: number, high: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}
function oklab(values: Float64Array, from: number, out: Float64Array, at: number): void {
  const r = toLinear(values[from]!), g = toLinear(values[from + 1]!), b = toLinear(values[from + 2]!);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[at] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[at + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[at + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}
const fraction = (value: number) => Math.round(value * 10_000) / 10_000;
function summary(source: number, candidate: number): GenerativeDetailRestoration['measurements'] {
  return Object.freeze({ detailRestorationVersion: GENERATIVE_DETAIL_RESTORATION_VERSION, detailSourceFraction: fraction(source), detailCandidateFraction: fraction(candidate) });
}
/** Weighted 3x3 binomial smoothing; empty cells neither contribute nor receive invented values. */
function smooth(values: Float64Array, weights: Float64Array, channels: number, gw: number, gh: number): Float64Array {
  const output = new Float64Array(values.length), sum = new Float64Array(channels);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const index = y * gw + x;
    if (weights[index] === 0) continue;
    let total = 0; sum.fill(0);
    for (let dy = -1; dy <= 1; dy++) {
      const row = y + dy;
      if (row < 0 || row >= gh) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const column = x + dx, neighbor = row * gw + column;
        if (column < 0 || column >= gw || weights[neighbor] === 0) continue;
        const weight = (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1) * weights[neighbor]!;
        total += weight;
        for (let channel = 0; channel < channels; channel++) sum[channel] += weight * values[neighbor * channels + channel]!;
      }
    }
    for (let channel = 0; channel < channels; channel++) output[index * channels + channel] = sum[channel]! / total;
  }
  return output;
}
function separable(values: Float64Array, gw: number, gh: number, pass: (read: (offset: number) => number, length: number, at: number) => number): Float64Array {
  const across = new Float64Array(values.length), output = new Float64Array(values.length);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) across[y * gw + x] = pass(offset => values[y * gw + x + offset]!, gw, x);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) output[y * gw + x] = pass(offset => across[(y + offset) * gw + x]!, gh, y);
  return output;
}
function dilate(values: Float64Array, gw: number, gh: number, radius: number): Float64Array {
  return separable(values, gw, gh, (read, length, at) => {
    let peak = 0;
    for (let offset = Math.max(-radius, -at); offset <= Math.min(radius, length - 1 - at); offset++) peak = Math.max(peak, read(offset));
    return peak;
  });
}
function feather(values: Float64Array, gw: number, gh: number): Float64Array {
  return separable(values, gw, gh, (read, length, at) => (2 * read(0) + (at > 0 ? read(-1) : 0) + (at < length - 1 ? read(1) : 0)) / (2 + Number(at > 0) + Number(at < length - 1)));
}
/** Softening keeps candidate detail a damped, correlated copy of source detail; removal, invention and decorrelation are edits. */
function bandChange(band: Float64Array, index: number): number {
  const at = index * 4, count = band[at + 3]!;
  if (count < 4) return 0;
  const source = band[at]! / count, result = band[at + 1]! / count, shared = band[at + 2]! / count;
  const residual = result - Math.max(0, shared) ** 2 / (source + NOISE);
  let change = smoothstep(1, 2, residual / Math.max(source, 4 * NOISE));
  if (source > 4 * NOISE) {
    const correlation = shared / Math.sqrt(source * Math.max(result, NOISE / 4));
    change = Math.max(change, smoothstep(4 * NOISE, 8 * NOISE, source) * Math.max(1 - smoothstep(1 / 32, 1 / 8, result / source), 1 - smoothstep(0.2, 0.45, correlation), smoothstep(1.4, 1.8, shared / source)));
  }
  return change;
}
/** A shared low-band shift counts as intended tone only when it explains most of the editable area. */
function sharedShift(delta: Float64Array, valid: Int32Array, weights: Float64Array): readonly number[] {
  const values = new Float64Array(valid.length);
  const median = [0, 1, 2].map(channel => { valid.forEach((index, at) => { values[at] = delta[index * 3 + channel]!; }); values.sort(); return values[valid.length >> 1]!; });
  let total = 0, explained = 0;
  for (const index of valid) {
    total += weights[index]!;
    if (Math.hypot(delta[index * 3]! - median[0]!, delta[index * 3 + 1]! - median[1]!, delta[index * 3 + 2]! - median[2]!) < CHANGE_LOW) explained += weights[index]!;
  }
  return explained >= 0.8 * total ? median : [0, 0, 0];
}

/**
 * Active pixels are source-opaque and inside nonzero mask permission; all others keep the candidate bytes,
 * which the transport already restored to source. Low bands are compared in encoded sRGB, where codec and
 * model softening preserve local means. Structurally unchanged areas take source detail plus the candidate's
 * low-band tone. Changed areas keep candidate structure and may recover missing grain from the exterior.
 * For removal, uniform-fill, recolour, and interior-recess/relighting intents, source structure is never reintroduced inside the target mask.
 */
export function restoreGenerativeDetail(source: Uint8Array, candidate: Uint8Array, mask: Uint8Array | null, width: number, height: number, mode: 'local' | 'tone' | 'structural' = 'structural', options?: GenerativeDetailRestorationOptions): GenerativeDetailRestoration {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || source.length !== width * height * 4 || candidate.length !== source.length || mask !== null && mask.length !== source.length) throw new Error('Generative detail restoration dimensions are invalid.');
  const intent = options?.intent ?? (options?.prompt ? classifyDetailRestorationIntent(options.prompt) : null);
  const repairOrNoSourceRestore = (intent !== null && isNoSourceRestoreIntent(intent))
    || (options?.prompt ? isContourColourSeamIntent(options.prompt, intent ?? undefined) : false);
  if (repairOrNoSourceRestore && mask !== null) {
    // Only the clean exterior can supply texture for an edit that removes, relights, harmonizes or repairs source structure.
    const output = new Uint8Array(candidate);
    let active = 0;
    for (let offset = 0; offset < output.length; offset += 4) {
      if (mask[offset + 3] === 0) {
        output[offset] = source[offset]!;
        output[offset + 1] = source[offset + 1]!;
        output[offset + 2] = source[offset + 2]!;
        output[offset + 3] = source[offset + 3]!;
      } else {
        output[offset + 3] = source[offset + 3]!;
        if (source[offset + 3] !== 0) active++;
      }
    }
    const grainEligible = active >= GRAIN_MIN_GEN_PIXELS;
    const grain = !options?.skipGrain && grainEligible
      ? applyGenerativeRingGrain(source, output, mask, width, height, {
        physics: options?.physics,
        seed: options?.grainSeed,
        exposureShift: intent === 'relight',
      })
      : undefined;
    return { pixels: output, measurements: summary(0, active ? 1 : 0), grainEligible, ...(grain ? { grain } : {}) };
  }
  if (mode === 'local' && mask !== null) mode = 'structural';
  if (mode === 'tone') return transferTone(source, candidate, mask, width, height);
  // Outside-mask pixels always come verbatim from source so detail restoration can never write or retain outside changes.
  const output = new Uint8Array(candidate);
  if (mask !== null) {
    for (let offset = 0; offset < output.length; offset += 4) {
      if (mask[offset + 3] === 0) {
        output[offset] = source[offset]!;
        output[offset + 1] = source[offset + 1]!;
        output[offset + 2] = source[offset + 2]!;
        output[offset + 3] = source[offset + 3]!;
      }
    }
  }
  const cell = Math.max(4, Math.min(16, Math.round(Math.sqrt(width * height) / 240)));
  const gw = Math.ceil(width / cell), gh = Math.ceil(height / cell), cells = gw * gh;
  const columnCell = Int32Array.from({ length: width }, (_, x) => Math.floor(x / cell));
  const isActive = (offset: number) => source[offset + 3] !== 0 && (mask === null || mask[offset + 3] !== 0);
  const means = new Float64Array(cells * 6), weights = new Float64Array(cells);
  let active = 0;
  for (let y = 0; y < height; y++) {
    const cellRow = Math.floor(y / cell) * gw;
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (!isActive(offset)) continue;
      const index = cellRow + columnCell[x]!, at = index * 6, alpha = source[offset + 3]! / 255;
      active++; weights[index] += alpha;
      for (let channel = 0; channel < 3; channel++) { means[at + channel] += alpha * source[offset + channel]!; means[at + 3 + channel] += alpha * candidate[offset + channel]!; }
    }
  }
  if (active < MIN_ACTIVE_PIXELS || gw < 4 || gh < 4) {
    const grainEligible = mask !== null && active >= GRAIN_MIN_GEN_PIXELS;
    const grain = !options?.skipGrain && grainEligible
      ? applyGenerativeRingGrain(source, output, mask, width, height, {
        physics: options?.physics,
        seed: options?.grainSeed,
      })
      : undefined;
    return { pixels: output, measurements: summary(0, active ? 1 : 0), grainEligible, ...(grain ? { grain } : {}) };
  }
  for (let index = 0; index < cells; index++) if (weights[index]! > 0) for (let channel = 0; channel < 6; channel++) means[index * 6 + channel] /= weights[index]! * 255;
  const detection = smooth(smooth(means, weights, 6, gw, gh), weights, 6, gw, gh), tone = smooth(detection, weights, 6, gw, gh);
  const reference = new Float64Array(cells * 2);
  for (let index = 0; index < cells; index++) for (let side = 0; side < 2; side++) reference[index * 2 + side] = 0.2126 * detection[index * 6 + side * 3]! + 0.7152 * detection[index * 6 + side * 3 + 1]! + 0.0722 * detection[index * 6 + side * 3 + 2]!;

  const gridX0 = new Int32Array(width), gridX1 = new Int32Array(width), gridFx = new Float64Array(width);
  for (let x = 0; x < width; x++) { const g = Math.max(0, Math.min(gw - 1, (x + 0.5) / cell - 0.5)), x0 = Math.floor(g); gridX0[x] = x0; gridX1[x] = Math.min(gw - 1, x0 + 1); gridFx[x] = g - x0; }
  const taps = new Int32Array(4), tapWeights = new Float64Array(4);
  let y0 = 0, y1 = 0, fy = 0;
  const row = (y: number) => { const g = Math.max(0, Math.min(gh - 1, (y + 0.5) / cell - 0.5)); y0 = Math.floor(g); y1 = Math.min(gh - 1, y0 + 1); fy = g - y0; };
  const prepare = (x: number, own: number, supported: boolean) => {
    const x0 = gridX0[x]!, x1 = gridX1[x]!, fx = gridFx[x]!;
    taps[0] = y0 * gw + x0; taps[1] = y0 * gw + x1; taps[2] = y1 * gw + x0; taps[3] = y1 * gw + x1;
    tapWeights[0] = (1 - fx) * (1 - fy); tapWeights[1] = fx * (1 - fy); tapWeights[2] = (1 - fx) * fy; tapWeights[3] = fx * fy;
    if (!supported) return;
    let total = 0;
    for (let tap = 0; tap < 4; tap++) { if (weights[taps[tap]!] === 0) tapWeights[tap] = 0; total += tapWeights[tap]!; }
    if (total > 1e-9) for (let tap = 0; tap < 4; tap++) tapWeights[tap] = tapWeights[tap]! / total;
    else { taps.fill(own); tapWeights.fill(0); tapWeights[0] = 1; }
  };
  const sample = (values: Float64Array, stride: number, channel: number) => tapWeights[0]! * values[taps[0]! * stride + channel]! + tapWeights[1]! * values[taps[1]! * stride + channel]! + tapWeights[2]! * values[taps[2]! * stride + channel]! + tapWeights[3]! * values[taps[3]! * stride + channel]!;
  const luma = (bytes: Uint8Array, offset: number) => (0.2126 * bytes[offset]! + 0.7152 * bytes[offset + 1]! + 0.0722 * bytes[offset + 2]!) / 255;

  const band = new Float64Array(cells * 4);
  for (let y = 0; y < height; y++) {
    row(y);
    const cellRow = Math.floor(y / cell) * gw;
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (!isActive(offset)) continue;
      const own = cellRow + columnCell[x]!;
      prepare(x, own, true);
      const sourceDetail = luma(source, offset) - sample(reference, 2, 0), candidateDetail = luma(candidate, offset) - sample(reference, 2, 1), at = own * 4;
      band[at] += sourceDetail * sourceDetail; band[at + 1] += candidateDetail * candidateDetail; band[at + 2] += sourceDetail * candidateDetail; band[at + 3]++;
    }
  }

  const delta = new Float64Array(cells * 3), magnitude = new Float64Array(cells), chromaDrop = new Float64Array(cells), lab = new Float64Array(6);
  const valid = Int32Array.from({ length: cells }, (_, index) => index).filter(index => weights[index]! > 0);
  for (const index of valid) {
    oklab(detection, index * 6, lab, 0); oklab(detection, index * 6 + 3, lab, 3);
    for (let channel = 0; channel < 3; channel++) delta[index * 3 + channel] = lab[3 + channel]! - lab[channel]!;
    magnitude[index] = Math.hypot(delta[index * 3]!, delta[index * 3 + 1]!, delta[index * 3 + 2]!);
    chromaDrop[index] = Math.max(0, Math.hypot(lab[1]!, lab[2]!) - Math.hypot(lab[4]!, lab[5]!));
  }
  const shift = sharedShift(delta, valid, weights);
  const noise = Float64Array.from(valid, index => magnitude[index]!).sort();
  const localLow = Math.max(CHANGE_LOW, 3 * (noise[noise.length >> 1] ?? 0));
  const localHigh = Math.max(localLow + 0.025, 4 * (noise[Math.floor(noise.length * 0.75)] ?? 0));
  const score = new Float64Array(cells), toneWeight = new Float64Array(cells), detail = new Float64Array(cells);
  for (const index of valid) {
    toneWeight[index] = smoothstep(TONE_LOW, TONE_HIGH, magnitude[index]!);
    const lowScore = smoothstep(mode === 'local' ? localLow : CHANGE_LOW, mode === 'local' ? localHigh : CHANGE_HIGH, Math.hypot(delta[index * 3]! - shift[0]!, delta[index * 3 + 1]! - shift[1]!, delta[index * 3 + 2]! - shift[2]!));
    // Translucent coloured overlays over dark surfaces have modest luma shifts but a clear OKLab chroma drop when erased.
    const removalChromaScore = mode === 'local' ? 0 : smoothstep(0.015, 0.035, chromaDrop[index]!);
    score[index] = Math.max(lowScore, removalChromaScore);
    detail[index] = bandChange(band, index);
  }
  // High-band evidence needs neighborhood consensus so isolated misregistration does not spread the candidate.
  for (const index of valid) {
    const x = index % gw, y = (index - x) / gw;
    let total = 0, count = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const column = x + dx, line = y + dy, neighbor = line * gw + column;
      if (column < 0 || column >= gw || line < 0 || line >= gh || weights[neighbor] === 0) continue;
      total += detail[neighbor]!; count++;
    }
    if (mode !== 'local') score[index] = Math.max(score[index]!, smoothstep(0.3, 0.6, total / count));
  }
  if (mode === 'local') cleanLocalChanges(score, magnitude, gw, gh);
  // Dilation exceeds the feather radius so every measured change keeps the exact candidate.
  const blend = feather(feather(dilate(score, gw, gh, 3), gw, gh), gw, gh);

  const generatedWeight = new Float32Array(width * height);
  let restored = 0, generated = 0, grainCandidatePixels = 0;
  for (let y = 0; y < height; y++) {
    row(y);
    const cellRow = Math.floor(y / cell) * gw;
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x, offset = pixel * 4;
      if (!isActive(offset)) continue;
      const own = cellRow + columnCell[x]!;
      prepare(x, own, false);
      const m = sample(blend, 1, 0);
      generatedWeight[pixel] = m;
      if (m > 0.75) grainCandidatePixels++;
      if (m >= 0.999) { generated++; continue; }
      // Never re-inject a source pixel whose strong saturation disappeared in the candidate (removed coloured overlay/text).
      const sr = source[offset]!, sg = source[offset + 1]!, sb = source[offset + 2]!;
      const cr = candidate[offset]!, cg = candidate[offset + 1]!, cb = candidate[offset + 2]!;
      const srcSat = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
      const candSat = Math.max(cr, cg, cb) - Math.min(cr, cg, cb);
      const maxDiff = Math.max(Math.abs(sr - cr), Math.abs(sg - cg), Math.abs(sb - cb));
      if (srcSat - candSat >= 24 && maxDiff >= 24) {
        generatedWeight[pixel] = 1;
        generated++;
        continue;
      }
      prepare(x, own, true);
      const k = mode === 'local' ? 0 : sample(toneWeight, 1, 0), exact = m <= 0.001;
      if (exact) restored++;
      for (let channel = 0; channel < 3; channel++) {
        const lift = k > 0.001 ? k * (sample(tone, 6, channel + 3) - sample(tone, 6, channel)) : 0;
        const base = Math.max(0, Math.min(1, source[offset + channel]! / 255 + lift));
        output[offset + channel] = exact ? Math.round(base * 255) : srgbByte(m * linear[candidate[offset + channel]!]! + (1 - m) * toLinear(base));
      }
    }
  }
  const grainEligible = mask !== null && grainCandidatePixels >= GRAIN_MIN_GEN_PIXELS;
  const grain = !options?.skipGrain && grainEligible
    ? applyGenerativeRingGrain(source, output, mask, width, height, {
      generatedWeight,
      physics: options?.physics,
      seed: options?.grainSeed,
    })
    : undefined;
  return {
    pixels: output,
    measurements: summary(restored / active, generated / active),
    grainEligible,
    ...(grainEligible && options?.skipGrain ? { generatedWeight } : {}),
    ...(grain ? { grain } : {}),
  };
}

/**
 * A paid fill gets ring grain only when the ring reads as camera noise: up to this multiple of the photo's flat sigma.
 * Measured on saved calls: camera-noise rings read 1.0-1.2x (cable photo, sneaker) and a textured shelf 2-3.2x; a ring
 * left on textured wood by a wide removal zone read 5.6-7.9x and speckled the dark dresser (live check w6).
 */
export const GENERATIVE_RING_GRAIN_MAX_FLAT_SIGMA = 4;

/**
 * Applies exterior-ring spectral/quilt grain strictly inside `mask` with `inwardFeatherPx: 0` so
 * a prior single inward feather is never stacked or variance-damped along thin masks.
 */
export function applyGenerativeRingGrain(
  source: Uint8Array,
  output: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  options?: {
    readonly generatedWeight?: Float32Array;
    readonly physics?: Pick<PhotoPhysicsProfile, 'sigmaFlat'>;
    readonly seed?: number;
    readonly exposureShift?: boolean;
  },
): ExteriorGrainResult {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (mask[(y * width + x) * 4 + 3] === 0) continue;
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  const generatedWeight = options?.generatedWeight;
  const excludedAt = (x: number, y: number) => mask[(y * width + x) * 4 + 3] !== 0;
  return applyExteriorRingGrain({
    source: { data: source, width, height },
    output,
    bounds: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
    excludedAt,
    exposureShift: options?.exposureShift ?? generatedWeight !== undefined,
    physics: options?.physics,
    maxRingToFlatSigma: GENERATIVE_RING_GRAIN_MAX_FLAT_SIGMA,
    seed: options?.seed,
    weightAt: (x, y) => !excludedAt(x, y) ? 0 : generatedWeight
      ? smoothstep(0.75, 0.9, generatedWeight[y * width + x]!) : 1,
  });
}

/** Isolated weak islands are carrier drift; retain substantial connected changes before expanding the seam. */
function cleanLocalChanges(score: Float64Array, magnitude: Float64Array, width: number, height: number): void {
  const ids = new Int32Array(score.length).fill(-1), queue = new Int32Array(score.length);
  const masses: number[] = [], peaks: number[] = [], sizes: number[] = [];
  let largest = 0;
  for (let start = 0; start < score.length; start++) {
    if (ids[start] !== -1 || score[start]! < 0.05) continue;
    const id = masses.length;
    let head = 0, tail = 1, mass = 0, peak = 0;
    queue[0] = start; ids[start] = id;
    while (head < tail) {
      const at = queue[head++]!, x = at % width, y = Math.floor(at / width);
      mass += score[at]! * magnitude[at]! ** 2; peak = Math.max(peak, score[at]!);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (ids[next] !== -1 || score[next]! < 0.05) continue;
          ids[next] = id; queue[tail++] = next;
        }
      }
    }
    masses.push(mass); peaks.push(peak); sizes.push(tail); largest = Math.max(largest, mass);
  }
  for (let i = 0; i < score.length; i++) {
    const id = ids[i]!;
    if (id < 0 || peaks[id]! < 0.75 || sizes[id]! < 2 || masses[id]! < largest * 0.03) score[i] = 0;
  }
}

const PRESERVATION_SENTENCE_RE = /^\s*(?:keep|preserve|retain|leave|maintain|do not|don't|never|without|no\s+objects?\b)/i;
const NEGATED_EDIT_RE = /\b(?:do not|don't|never|without|no\s+\w+(?:\s+\w+){0,3}\s+needs?)\s+(?:remove|removing|removal|erase|erasing|delete|recolou?r\w*|repaint\w*|fill\w*|relight\w*|change|changing|alter|altering)(?:\s+(?:the|its|their)\s+(?:lighting|light|glass|shading|reflections?))?/gi;
const REMOVAL_INTENT_RE = /\b(?:remove|removing|removed|erase|erasing|erased|delete|deleting|deleted|strip(?:ping)?\s+(?:away|off|out|the|this|these|that|all|any)|eliminate|eliminating|wipe\s+out|clear\s+(?:the\s+)?(?:text|watermark|overlay|badge|logo|label|sticker|mark|caption|stamp))\b/i;
const UNIFORM_FILL_INTENT_RE = /\b(?:fill(?:ed|ing)?\s+(?:[\w\s'-]{0,30})?\bwith\s+(?:a\s+)?(?:solid|flat|uniform|clean|sampled|surrounding|white|black|grey|gray)|replace(?:d|ing)?\s+(?:[\w\s'-]{0,40})?\bwith\s+(?:the\s+)?(?:surrounding|sampled|clean|solid|flat|uniform)\s+(?:backdrop|background|white|colou?r)|solid\s+(?:white|black|grey|gray|colou?r)\s+(?:fill|background|backdrop))\b/i;
const RECOLOR_INTENT_RE = /\b(?:recolou?r\w*|re-?paint\w*|colou?r[- ]variant|change\s+(?:the\s+|its\s+|their\s+)?colou?r|dye(?:d|ing)?)\b/i;
const MAKE_COLOUR_INTENT_RE = /\b(?:make|turn|paint|tint)\s+(?:the\s+|this\s+|these\s+|that\s+|it\s+)?(?!(?:a\s+)?(?:tightly|localized|subtle|smooth|lighting|tone|shadow|contact)\b)(?:[\w'-]+\s+){0,3}(?:dark|light|deep|bright|pale|matte|gloss|satin|royal|navy|forest|crimson|burnt)?\s*(?:red|blue|green|yellow|orange|purple|violet|pink|black|white|grey|gray|brown|tan|beige|navy|teal|cyan|magenta|gold|silver|bronze|burgundy|maroon|olive|cream|ivory|charcoal|crimson)\b/i;
const LOCALIZED_SHADOW_OR_GROUNDING_RE = /\b(?:contact\s+shadow|cast\s+shadow|floor\s+shadow|drop\s+shadow|ground\s+(?:the|this|these|it)\b|sit\s+in\s+the\s+room|shadow\s+where\b|add\s+(?:a\s+)?(?:[\w,\s-]{0,30})?shadow)\b/i;
const INTERIOR_RECESS_OR_RELIGHT_INTENT_RE = /\b(?:through\s+(?:the\s+|all\s+)?(?:[\w-]+\s+){0,2}(?:glass|windows?|panes?|glazing)|(?:behind|inside)\s+(?:the\s+|all\s+)?(?:[\w-]+\s+){0,2}(?:glass|windows?|panes?|lockers?|cubbies|cubby|recess(?:es)?|compartments?)|recess(?:ed|ing|es)?\s+(?:interiors?|compartments?|cubbies|cubby|side|back|shading|shadows?|lighting|depth|items?|objects?|contents?)|interior\s+(?:recess(?:es)?|depth|shading|lighting|shadows?|falloff)|(?:glass|window|pane|glazing)\s+(?:reflections?|refractions?|sheen|glare|haze|veil)|pasted[- ]in|pasted\s+(?:onto|layer)|harmoniz(?:e|ed|ing)|relight(?:ing|ed)?|(?:rebuild|rework|rematch|match(?:ing)?|adjust(?:ing|ed)?|harmoniz\w*)\s+(?:the\s+|their\s+|its\s+)?(?:[\w-]+\s+){0,2}(?:lighting|light|shading|illumination|ambient\s+light)|light(?:ing)?\s+(?:that\s+matches|matching|falloff|integration)|ambient\s+light\s+falloff|shelf\s+contact|contact\s+shading)\b/i;
const CONTOUR_REPAIR_SEAM_RE = /\b(?:harmoniz(?:e|ed|ing)|repair(?:ed|ing)?|reconstruct(?:ed|ing)?|seam\s+step|seam\s+blend|blend\s+(?:the\s+)?(?:seam|pasted|layer)|pasted[- ]in|pasted\s+(?:onto|layer)|relight(?:ing|ed)?|match\s+(?:the\s+)?(?:surrounding\s+)?(?:tone|colou?r|lighting|shading))\b/i;

function actionableClauses(text: string): string {
  const stripped = text.replace(/^\s*(?:LOCAL|TONE|STRUCTURAL)\s+EDIT:\s*/i, '');
  const kept = stripped
    .split(/(?<=[.!?])\s+|\n+/)
    .map(sentence => sentence.trim())
    .filter(sentence => sentence.length > 0 && !PRESERVATION_SENTENCE_RE.test(sentence))
    .map(sentence => sentence.replace(NEGATED_EDIT_RE, ''));
  return kept.join(' ');
}

/** True for edit intents where detail restoration must never reintroduce source structure inside the target mask. */
export function isNoSourceRestoreIntent(intent: DetailRestorationIntent): boolean {
  return intent === 'removal' || intent === 'uniform-fill' || intent === 'recolor' || intent === 'relight';
}

/**
 * True when screened-Poisson seam integration should use `{ kind: 'contour-colour' }` (relight, harmonize, repair)
 * rather than standard edge-stopped Poisson (removal, add, uniform-fill, recolor).
 */
export function isContourColourSeamIntent(prompt: string, intent?: DetailRestorationIntent): boolean {
  const resolved = intent ?? (prompt.trim().length > 0 ? classifyDetailRestorationIntent(prompt) : 'structural');
  if (resolved === 'removal' || resolved === 'uniform-fill' || resolved === 'recolor') return false;
  if (resolved === 'relight') return true;
  const clauses = actionableClauses(prompt);
  return clauses.length > 0 && CONTOUR_REPAIR_SEAM_RE.test(clauses);
}

/** Classifies request/prompt/summary text into the edit intent class governing detail restoration and guards. */
export function classifyDetailRestorationIntent(...texts: readonly (string | null | undefined)[]): DetailRestorationIntent {
  const nonEmpty = texts.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  if (nonEmpty.length === 0) return 'structural';
  for (const text of nonEmpty) {
    const clauses = actionableClauses(text);
    if (!clauses) continue;
    if (REMOVAL_INTENT_RE.test(clauses)) return 'removal';
    if (UNIFORM_FILL_INTENT_RE.test(clauses) || generalImageFlatFillIntentOf(text) === 'intended') return 'uniform-fill';
    if (RECOLOR_INTENT_RE.test(clauses) || MAKE_COLOUR_INTENT_RE.test(clauses)) return 'recolor';
    if (INTERIOR_RECESS_OR_RELIGHT_INTENT_RE.test(clauses) || LOCALIZED_SHADOW_OR_GROUNDING_RE.test(clauses)) return 'relight';
  }
  const primary = nonEmpty[0]!;
  return generativePreservationMode(primary) === 'tone' ? 'tone' : 'structural';
}

/** Transport prompts describe the intended edit; preservation prefixes make that intent explicit without changing the wire format. */
export function generativePreservationMode(prompt: string): 'local' | 'tone' | 'structural' {
  if (/^\s*LOCAL EDIT:/i.test(prompt)) return 'local';
  if (/^\s*TONE EDIT:/i.test(prompt)) {
    const clauses = actionableClauses(prompt);
    if (REMOVAL_INTENT_RE.test(clauses)) return 'local';
    // Contact shadows, grounding, recolours and uniform fills create localized spatial structure that coarse transferTone destroys.
    if (LOCALIZED_SHADOW_OR_GROUNDING_RE.test(clauses) || RECOLOR_INTENT_RE.test(clauses) || MAKE_COLOUR_INTENT_RE.test(clauses) || UNIFORM_FILL_INTENT_RE.test(clauses)) return 'structural';
    return 'tone';
  }
  if (/^\s*STRUCTURAL EDIT:/i.test(prompt)) return 'structural';
  const instruction = actionableClauses(prompt.split(/[.;\n]/)[0] ?? prompt);
  if (/\b(remove|erase|retouch|repair|cleanup|clean up)\b/i.test(instruction) && !/\b(background|backdrop|entire|whole)\b/i.test(instruction)) return 'local';
  if (/\b(relight|relighting|lighting|light|sunlight|tone|exposure|white balance|warmth|color grade|colour grade)\b/i.test(instruction)
    && !/\b(replace|remove|extend|rearrange|reshape|add (?:a |an )?(?:object|tree|building))\b/i.test(instruction)
    && !LOCALIZED_SHADOW_OR_GROUNDING_RE.test(actionableClauses(prompt))) return 'tone';
  return 'structural';
}

/** A coarse linear-light difference field carries illumination, never the provider's edges or displaced geometry. */
function transferTone(source: Uint8Array, candidate: Uint8Array, mask: Uint8Array | null, width: number, height: number): GenerativeDetailRestoration {
  const cell = Math.max(16, Math.round(Math.min(width, height) / 32));
  const gw = Math.ceil(width / cell), gh = Math.ceil(height / cell);
  const delta = new Float64Array(gw * gh * 3), weights = new Float64Array(gw * gh);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4, index = Math.floor(y / cell) * gw + Math.floor(x / cell);
    if (source[at + 3] === 0 || mask !== null && mask[at + 3] === 0) continue;
    weights[index]++;
    for (let c = 0; c < 3; c++) delta[index * 3 + c] += linear[candidate[at + c]!]! - linear[source[at + c]!]!;
  }
  for (let i = 0; i < weights.length; i++) if (weights[i]) for (let c = 0; c < 3; c++) delta[i * 3 + c] /= weights[i]!;
  const field = smooth(smooth(delta, weights, 3, gw, gh), weights, 3, gw, gh);
  const output = new Uint8Array(source);
  const featherWeights = mask !== null ? inwardFeatherWeights(mask, width, height, PIXEL_LOCK_INWARD_FEATHER_PX) : null;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = y * width + x, at = pixel * 4;
    const fw = featherWeights ? featherWeights[pixel]! : 1;
    if (source[at + 3] === 0 || fw <= 0) continue;
    const gx = Math.max(0, Math.min(gw - 1, (x + 0.5) / cell - 0.5)), gy = Math.max(0, Math.min(gh - 1, (y + 0.5) / cell - 0.5));
    const x0 = Math.floor(gx), y0 = Math.floor(gy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1), fx = gx - x0, fy = gy - y0;
    for (let c = 0; c < 3; c++) {
      const lift = ((1 - fy) * ((1 - fx) * field[(y0 * gw + x0) * 3 + c]! + fx * field[(y0 * gw + x1) * 3 + c]!)
        + fy * ((1 - fx) * field[(y1 * gw + x0) * 3 + c]! + fx * field[(y1 * gw + x1) * 3 + c]!)) * fw;
      output[at + c] = srgbByte(linear[source[at + c]!]! + lift);
    }
  }
  return { pixels: output, measurements: summary(1, 0) };
}
