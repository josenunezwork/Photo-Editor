import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { squaredDistanceTransform } from '@/lib/marketplace/morphology';
import { maskCrop } from '../engine-eval/removalMaskAtlas';

export interface CohortInk {
  readonly rgb: readonly [number, number, number];
  readonly opacity: number;
}

export interface CohortShadowSpec {
  /** Exposed knockout cast-shadow cover cast_shadow(g) * (1 - g) in [0, 1], length = width * height. */
  readonly cover: Float32Array;
  /** Optional binary glyph mask (>0 on ink strokes) to check for bright knockout-rim overshoot. */
  readonly inkMask?: Uint8Array;
  /** Shadow pigment RGB in gamma-sRGB (default [0, 0, 0] for Photoshop Multiply). */
  readonly shadowRgb?: readonly [number, number, number];
  /** Upper bound on fitted residual shadow gain k_res (default 0.65). */
  readonly maxGain?: number;
}

export interface ShadowLiftStats {
  readonly shadowEntered: number;
  readonly shadowSamples: number;
  readonly shadowCorrelation: number;
  readonly shadowSourceCorrelation: number;
  readonly shadowGain: number;
  readonly shadowTriggered: number;
  readonly shadowRejected: number;
  readonly shadowCorrected: number;
  readonly rimOvershootCorrected: number;
}

const MAX_HUE_TANGENT = Math.tan(18 * Math.PI / 180);
const MAX_SOURCE_HUE_TANGENT = Math.tan(24 * Math.PI / 180);
const RING_INNER = 2;
const RING_OUTER = 12;
const MIN_RING_SAMPLES = 32;
const MIN_SHADOW_SAMPLES = 32;
const MIN_SHADOW_CORRELATION = 0.45;
const MIN_SHADOW_SOURCE_CORRELATION = 0.30;

function percentile(sorted: Float32Array, fraction: number): number {
  const index = (sorted.length - 1) * fraction;
  const low = Math.floor(index);
  return sorted[low]! + (sorted[Math.ceil(index)]! - sorted[low]!) * (index - low);
}

function supportBounds(mask: Uint8Array, width: number, height: number) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      if (x < left) left = x;
      if (y < top) top = y;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return;
  const x = Math.max(0, left - RING_OUTER), y = Math.max(0, top - RING_OUTER);
  return { x, y, width: Math.min(width, right + 1 + RING_OUTER) - x,
    height: Math.min(height, bottom + 1 + RING_OUTER) - y };
}

// Relax the four-connected Dirichlet problem with the opaque exterior held fixed.
function relaxChroma(along: Float32Array, across: Float32Array, unknown: Uint32Array, width: number, height: number) {
  const lastRow = width * (height - 1);
  for (let sweep = 0; sweep < 24; sweep++) {
    const step = sweep % 2 ? -1 : 1;
    let change = 0;
    for (let j = step > 0 ? 0 : unknown.length - 1; j >= 0 && j < unknown.length; j += step) {
      const i = unknown[j]!;
      const x = i % width;
      let sumU = 0, sumV = 0, count = 0;
      if (x) { sumU += along[i - 1]!; sumV += across[i - 1]!; count++; }
      if (x + 1 < width) { sumU += along[i + 1]!; sumV += across[i + 1]!; count++; }
      if (i >= width) { sumU += along[i - width]!; sumV += across[i - width]!; count++; }
      if (i < lastRow) { sumU += along[i + width]!; sumV += across[i + width]!; count++; }
      const nextU = sumU / count, nextV = sumV / count;
      change = Math.max(change, Math.abs(nextU - along[i]!), Math.abs(nextV - across[i]!));
      along[i] = nextU;
      across[i] = nextV;
    }
    if (change < 0.05) break;
  }
}

function unmixChannel(observed: number, pigment: number, opacity: number) {
  // The cohort optics fit estimates ink and transmission in gamma-encoded sRGB.
  return Math.round(Math.max(0, Math.min(255, (observed - opacity * pigment) / (1 - opacity))));
}

function lumaOf(data: Uint8Array, offset: number): number {
  return 0.299 * data[offset]! + 0.587 * data[offset + 1]! + 0.114 * data[offset + 2]!;
}

function relaxScalar(values: Float32Array, unknown: Uint32Array, width: number, height: number, sweeps = 36) {
  const lastRow = width * (height - 1);
  for (let sweep = 0; sweep < sweeps; sweep++) {
    const step = sweep % 2 ? -1 : 1;
    let change = 0;
    for (let j = step > 0 ? 0 : unknown.length - 1; j >= 0 && j < unknown.length; j += step) {
      const i = unknown[j]!;
      const x = i % width;
      let sum = 0, count = 0;
      if (x) { sum += values[i - 1]!; count++; }
      if (x + 1 < width) { sum += values[i + 1]!; count++; }
      if (i >= width) { sum += values[i - width]!; count++; }
      if (i < lastRow) { sum += values[i + width]!; count++; }
      const next = sum / count;
      change = Math.max(change, Math.abs(next - values[i]!));
      values[i] = next;
    }
    if (change < 0.05) break;
  }
}

function pearsonCorrelation(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  let meanX = 0, meanY = 0;
  for (let i = 0; i < n; i++) {
    meanX += xs[i]!;
    meanY += ys[i]!;
  }
  meanX /= n;
  meanY /= n;
  let num = 0, denX = 0, denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  return denX > 0 && denY > 0 ? num / Math.sqrt(denX * denY) : 0;
}

/**
 * Construct the Porter-Duff knockout cast-shadow cover field cast_shadow(g) * (1 - g)
 * from a binary glyph mask, directional shift (dx, dy), and Gaussian blur sigma.
 */
export function estimateDirectionalShadowCover(
  inkMask: Uint8Array,
  width: number,
  height: number,
  offset: readonly [number, number],
  sigma = 2.0,
): Float32Array {
  if (inkMask.length !== width * height) {
    throw new Error('Directional shadow cover requires matching ink mask dimensions.');
  }
  const radius = Math.max(1, Math.ceil(3 * sigma));
  const kernel = new Float32Array(2 * radius + 1);
  let kSum = 0;
  for (let k = -radius; k <= radius; k++) {
    const v = Math.exp(-(k * k) / (2 * sigma * sigma));
    kernel[k + radius] = v;
    kSum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= kSum;

  const horiz = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = Math.max(0, Math.min(width - 1, x + k));
        acc += (inkMask[row + sx]! > 0 ? 1 : 0) * kernel[k + radius]!;
      }
      horiz[row + x] = acc;
    }
  }
  const blurred = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = Math.max(0, Math.min(height - 1, y + k));
        acc += horiz[sy * width + x]! * kernel[k + radius]!;
      }
      blurred[y * width + x] = acc;
    }
  }

  const [dx, dy] = offset;
  const cover = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x++) {
      const sx = x - dx;
      if (sx < 0 || sx >= width) continue;
      const p = y * width + x;
      if (inkMask[p]!) continue;
      cover[p] = blurred[sy * width + sx]!;
    }
  }
  return cover;
}

const EMPTY_SHADOW_STATS: ShadowLiftStats = {
  shadowEntered: 0,
  shadowSamples: 0,
  shadowCorrelation: 0,
  shadowSourceCorrelation: 0,
  shadowGain: 0,
  shadowTriggered: 0,
  shadowRejected: 0,
  shadowCorrected: 0,
  rimOvershootCorrected: 0,
};

/**
 * Lift a surviving directional drop-shadow cloud in gamma-encoded sRGB using
 * the registered exposed shadow footprint cast_shadow(g) * (1 - g), gated strictly on
 * positive spatial correlation (r >= 0.45) and causal source darkening.
 */
export function liftCatalogueShadowCloud(
  source: Raster,
  draft: Raster,
  permission: Uint8Array,
  shadow: CohortShadowSpec,
  protectedPixels?: Uint8Array,
): { readonly raster: Raster; readonly stats: ShadowLiftStats } {
  const { width, height } = source;
  const pixels = width * height;
  if (width !== draft.width || height !== draft.height || source.data.length !== pixels * 4
    || draft.data.length !== source.data.length || permission.length !== pixels
    || shadow.cover.length !== pixels
    || (shadow.inkMask && shadow.inkMask.length !== pixels)
    || (protectedPixels && protectedPixels.length !== pixels)) {
    throw new Error('Directional shadow lift requires matching source, draft, permission and cover grids.');
  }
  const reject = (partial: Partial<ShadowLiftStats> = {}) => ({
    raster: draft,
    stats: { ...EMPTY_SHADOW_STATS, shadowEntered: 1, shadowRejected: 1, ...partial },
  });

  const bounds = supportBounds(permission, width, height);
  if (!bounds) return reject();
  const mask = maskCrop(permission, width, bounds);
  const distances = squaredDistanceTransform(mask, bounds.width, bounds.height);
  const bw = bounds.width, bh = bounds.height;
  const ringLuma = new Float32Array(bw * bh);
  const unknown = new Uint32Array(bw * bh);
  let unknownCount = 0;
  let anchorSum = 0, anchorCount = 0;

  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = y * bw + x;
      const p = (bounds.y + y) * width + bounds.x + x;
      const off = p * 4;
      const inShadow = shadow.cover[p]! > 0.02;
      const inInk = Boolean(shadow.inkMask?.[p]);
      const nearBoundary = mask[i] === 0 && distances[i]! <= RING_INNER ** 2;
      const sameAsSource = Math.abs(source.data[off]! - draft.data[off]!) <= 2
        && Math.abs(source.data[off + 1]! - draft.data[off + 1]!) <= 2
        && Math.abs(source.data[off + 2]! - draft.data[off + 2]!) <= 2;
      const cleanInteriorAnchor = mask[i] === 255 && !inShadow && (
        (!inInk && sameAsSource)
        || (inInk && !sameAsSource && x > 0 && x + 1 < bw && y > 0 && y + 1 < bh
          && Boolean(shadow.inkMask?.[p - 1] && shadow.inkMask?.[p + 1] && shadow.inkMask?.[p - width] && shadow.inkMask?.[p + width]))
      );
      const cleanExteriorAnchor = mask[i] === 0 && !nearBoundary && !inShadow && !inInk;
      if ((cleanInteriorAnchor || cleanExteriorAnchor) && !protectedPixels?.[p] && source.data[off + 3] === 255) {
        const l = lumaOf(draft.data, off);
        ringLuma[i] = l;
        anchorSum += l;
        anchorCount++;
      } else {
        unknown[unknownCount++] = i;
      }
    }
  }
  if (anchorCount < MIN_RING_SAMPLES) return reject();
  const meanAnchor = anchorSum / anchorCount;
  const interior = unknown.subarray(0, unknownCount);
  for (const i of interior) ringLuma[i] = meanAnchor;
  relaxScalar(ringLuma, interior, bw, bh);

  const shadowRgb = shadow.shadowRgb ?? ([0, 0, 0] as const);
  const shadowLuma = 0.299 * shadowRgb[0] + 0.587 * shadowRgb[1] + 0.114 * shadowRgb[2];
  const maxGain = Math.max(0, Math.min(0.75, shadow.maxGain ?? 0.65));

  const covers: number[] = [];
  const draftDeficits: number[] = [];
  const sourceDeficits: number[] = [];
  const sampleIndices: number[] = [];
  const sampleCropIndices: number[] = [];
  let deficitSum = 0;

  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = y * bw + x;
      if (mask[i] !== 255) continue;
      const p = (bounds.y + y) * width + bounds.x + x;
      if (protectedPixels?.[p]) continue;
      const c = shadow.cover[p]!;
      if (c <= 0.05) continue;
      const off = p * 4;
      if (source.data[off + 3] !== 255 || draft.data[off + 3] !== 255) continue;
      const expected = ringLuma[i]!;
      const dDraft = expected - lumaOf(draft.data, off);
      const dSrc = expected - lumaOf(source.data, off);
      covers.push(c);
      draftDeficits.push(dDraft);
      sourceDeficits.push(dSrc);
      sampleIndices.push(p);
      sampleCropIndices.push(i);
      deficitSum += dDraft;
    }
  }
  if (covers.length < MIN_SHADOW_SAMPLES) return reject({ shadowSamples: covers.length });
  const rDraft = pearsonCorrelation(covers, draftDeficits);
  const rSrc = pearsonCorrelation(covers, sourceDeficits);
  const meanDeficit = deficitSum / covers.length;
  if (rDraft < MIN_SHADOW_CORRELATION || rSrc < MIN_SHADOW_SOURCE_CORRELATION || meanDeficit < 2.5) {
    return reject({
      shadowSamples: covers.length,
      shadowCorrelation: rDraft,
      shadowSourceCorrelation: rSrc,
    });
  }

  // Fit scalar shadow gain k_res minimizing ||(L_ring - L_draft) - k * cover * (L_ring - S_luma)||^2.
  let num = 0, den = 0;
  for (let s = 0; s < covers.length; s++) {
    const i = sampleCropIndices[s]!;
    const basis = covers[s]! * Math.max(1, ringLuma[i]! - shadowLuma);
    num += basis * draftDeficits[s]!;
    den += basis * basis;
  }
  const gain = den > 0 ? Math.max(0, Math.min(maxGain, num / den)) : 0;
  if (gain < 0.04) {
    return reject({
      shadowSamples: covers.length,
      shadowCorrelation: rDraft,
      shadowSourceCorrelation: rSrc,
      shadowGain: gain,
    });
  }

  let output: Uint8Array | undefined;
  let shadowCorrected = 0;
  for (let s = 0; s < sampleIndices.length; s++) {
    const p = sampleIndices[s]!;
    const dDraft = draftDeficits[s]!;
    if (dDraft <= 1.5) continue;
    const off = p * 4;
    const aSh = Math.min(0.75, gain * covers[s]!);
    const inv = 1 / Math.max(0.25, 1 - aSh);
    const rr = Math.round(Math.max(0, Math.min(255, (draft.data[off]! - aSh * shadowRgb[0]) * inv)));
    const gg = Math.round(Math.max(0, Math.min(255, (draft.data[off + 1]! - aSh * shadowRgb[1]) * inv)));
    const bb = Math.round(Math.max(0, Math.min(255, (draft.data[off + 2]! - aSh * shadowRgb[2]) * inv)));
    if (rr === draft.data[off]! && gg === draft.data[off + 1]! && bb === draft.data[off + 2]!) continue;
    output ??= draft.data.slice();
    output[off] = rr;
    output[off + 1] = gg;
    output[off + 2] = bb;
    shadowCorrected++;
  }

  // Check for bright knockout deconvolution rim overshoot (1-3 px adjacent to inkMask where cover < 0.06).
  let rimOvershootCorrected = 0;
  if (shadow.inkMask && shadowCorrected > 0) {
    const inkCrop = maskCrop(shadow.inkMask, width, bounds);
    const inkDist = squaredDistanceTransform(inkCrop, bw, bh);
    const rimRatios: number[] = [];
    const rimPixels: { p: number; excess: number }[] = [];
    let rimTotal = 0;
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const i = y * bw + x;
        if (mask[i] !== 255 || inkCrop[i]! > 0) continue;
        const d2 = inkDist[i]!;
        if (d2 === 0 || d2 > 9) continue;
        const p = (bounds.y + y) * width + bounds.x + x;
        if (protectedPixels?.[p] || shadow.cover[p]! >= 0.06) continue;
        const off = p * 4;
        if (source.data[off + 3] !== 255 || draft.data[off + 3] !== 255) continue;
        rimTotal++;
        const expected = ringLuma[i]!;
        const excess = lumaOf(draft.data, off) - expected;
        if (excess > 2.5) {
          rimRatios.push(excess / Math.max(20, expected));
          rimPixels.push({ p, excess });
        }
      }
    }
    const meanExcess = rimPixels.length
      ? rimPixels.reduce((acc, item) => acc + item.excess, 0) / rimPixels.length
      : 0;
    if (rimPixels.length >= 16 && rimTotal > 0 && rimPixels.length / rimTotal >= 0.15 && meanExcess >= 5.0) {
      const sorted = Float32Array.from(rimRatios).sort();
      const eps = Math.min(0.32, percentile(sorted, 0.5));
      if (eps >= 0.04) {
        const scale = 1 / (1 + eps);
        for (const { p } of rimPixels) {
          const off = p * 4;
          const rr = Math.round(Math.max(0, Math.min(255, draft.data[off]! * scale)));
          const gg = Math.round(Math.max(0, Math.min(255, draft.data[off + 1]! * scale)));
          const bb = Math.round(Math.max(0, Math.min(255, draft.data[off + 2]! * scale)));
          if (rr === draft.data[off]! && gg === draft.data[off + 1]! && bb === draft.data[off + 2]!) continue;
          output ??= draft.data.slice();
          output[off] = rr;
          output[off + 1] = gg;
          output[off + 2] = bb;
          rimOvershootCorrected++;
        }
      }
    }
  }

  return {
    raster: output ? { ...draft, data: output } : draft,
    stats: {
      shadowEntered: 1,
      shadowSamples: covers.length,
      shadowCorrelation: rDraft,
      shadowSourceCorrelation: rSrc,
      shadowGain: gain,
      shadowTriggered: shadowCorrected > 0 ? 1 : 0,
      shadowRejected: shadowCorrected > 0 ? 0 : 1,
      shadowCorrected,
      rimOvershootCorrected,
    },
  };
}

/** Undo a measured remnant of registered ink (and optional cast shadow) after fill and rail repair. */
export function suppressCatalogueInkGhosts(source: Raster, draft: Raster, permission: Uint8Array,
  ink: CohortInk, protectedPixels?: Uint8Array, shadow?: CohortShadowSpec,
) {
  const started = performance.now();
  const stats = { entered: 1, ringSamples: 0, ringP99: 0, threshold: 0,
    examined: 0, sourceRejected: 0, envelopeRejected: 0, hueRejected: 0,
    residualBefore: 0, residualAfter: 0, corrected: 0,
    ...EMPTY_SHADOW_STATS };
  const finish = (raster = draft, shadowStats: ShadowLiftStats = EMPTY_SHADOW_STATS) => ({
    raster,
    stats: { ...stats, ...shadowStats, milliseconds: performance.now() - started },
  });
  const applyOptionalShadow = (current: Raster) => {
    if (!shadow) return finish(current);
    const lifted = liftCatalogueShadowCloud(source, current, permission, shadow, protectedPixels);
    return finish(lifted.raster, lifted.stats);
  };
  const { width, height } = source;
  if (width !== draft.width || height !== draft.height || source.data.length !== width * height * 4
    || draft.data.length !== source.data.length || permission.length !== width * height
    || (protectedPixels && protectedPixels.length !== permission.length)) {
    throw new Error('Ink suppression requires matching source, fill and permission grids.');
  }
  if (!Array.isArray(ink.rgb) || ink.rgb.length !== 3 || !ink.rgb.every(value => Number.isFinite(value) && value >= 0 && value <= 255)
    || !(ink.opacity > 0 && ink.opacity <= 1)) return applyOptionalShadow(draft);

  const [r, g, b] = ink.rgb;
  const isCrimsonInk = r - g > 2.5 * Math.abs(g - b);
  const mean = (r + g + b) / 3;
  const inkChroma = Math.hypot(r - mean, g - mean, b - mean);
  if (inkChroma < 12) return applyOptionalShadow(draft);
  const uR = (r - mean) / inkChroma, uG = (g - mean) / inkChroma, uB = (b - mean) / inkChroma;
  const vR = (uG - uB) / Math.sqrt(3), vG = (uB - uR) / Math.sqrt(3);
  const project = (rgb: Uint8Array, offset: number) => uR * (rgb[offset]! - rgb[offset + 2]!)
    + uG * (rgb[offset + 1]! - rgb[offset + 2]!);

  const bounds = supportBounds(permission, width, height);
  if (!bounds) return applyOptionalShadow(draft);
  const mask = maskCrop(permission, width, bounds);
  const distances = squaredDistanceTransform(mask, bounds.width, bounds.height);
  const along = new Float32Array(mask.length);
  const across = new Float32Array(mask.length);
  const unknown = new Uint32Array(mask.length);
  const samples = new Float32Array(mask.length);
  let acrossSum = 0, unknownCount = 0;
  for (let y = 0; y < bounds.height; y++) {
    for (let x = 0; x < bounds.width; x++) {
      const i = y * bounds.width + x, p = (bounds.y + y) * width + bounds.x + x;
      const offset = p * 4;
      const distance = distances[i]!;
      // The immediate exterior can still carry JPEG chroma spill from the artwork.
      if (distance <= RING_INNER ** 2 || protectedPixels?.[p] || source.data[offset + 3] !== 255) {
        unknown[unknownCount++] = i;
        continue;
      }
      const chroma = project(source.data, offset);
      along[i] = chroma;
      across[i] = vR * (source.data[offset]! - source.data[offset + 2]!)
        + vG * (source.data[offset + 1]! - source.data[offset + 2]!);
      if (distance <= RING_OUTER ** 2) {
        samples[stats.ringSamples++] = chroma;
        acrossSum += across[i]!;
      }
    }
  }
  if (stats.ringSamples < MIN_RING_SAMPLES) return applyOptionalShadow(draft);
  const ring = samples.subarray(0, stats.ringSamples).sort();
  const median = percentile(ring, 0.5);
  stats.ringP99 = percentile(ring, 0.99);
  stats.threshold = Math.max(12, 3.5 * percentile(ring.map(value => Math.abs(value - median)).sort(), 0.5));
  const acrossMean = acrossSum / stats.ringSamples;
  const interior = unknown.subarray(0, unknownCount);
  for (const i of interior) {
    along[i] = median;
    across[i] = acrossMean;
  }
  relaxChroma(along, across, interior, bounds.width, bounds.height);

  const opacityCap = Math.min(0.78, ink.opacity + 0.18);
  let output: Uint8Array | undefined;
  for (let y = 0; y < bounds.height; y++) {
    for (let x = 0; x < bounds.width; x++) {
      const i = y * bounds.width + x, p = (bounds.y + y) * width + bounds.x + x;
      if (mask[i] !== 255 || protectedPixels?.[p]) continue;
      const offset = p * 4;
      if (source.data[offset + 3] !== 255 || draft.data[offset + 3] !== 255) continue;
      stats.examined++;
      const chroma = project(draft.data, offset);
      const residual = chroma > stats.ringP99 + 18;
      stats.residualBefore += Number(residual);
      const target = along[i]!;
      const delta = chroma - target;
      const envelope = Math.max(target, stats.ringP99) + stats.threshold;
      const sourceChroma = project(source.data, offset);
      if (delta <= stats.threshold || target >= inkChroma) continue;
      // A genuine translucent ink remnant cannot exceed the ink's own chroma or exceed the source's ink chroma.
      if (chroma > inkChroma + 4 || sourceChroma < chroma - 2) {
        stats.sourceRejected += Number(chroma > envelope && sourceChroma <= target + stats.threshold);
        continue;
      }
      if (sourceChroma <= target + stats.threshold) {
        stats.sourceRejected += Number(chroma > envelope);
        continue;
      }
      const R = draft.data[offset]!, G = draft.data[offset + 1]!, B = draft.data[offset + 2]!;
      const offAxis = vR * (R - B) + vG * (G - B) - across[i]!;
      const srcDelta = sourceChroma - target;
      const srcOffAxis = vR * (source.data[offset]! - source.data[offset + 2]!)
        + vG * (source.data[offset + 1]! - source.data[offset + 2]!) - across[i]!;
      // Crimson ink retains its red-dominance guard; any chromatic seed ink must stay within the 18-degree cone.
      const hueMatches = Math.abs(offAxis) <= MAX_HUE_TANGENT * delta && (
        isCrimsonInk
          ? R - G > 2.5 * Math.abs(G - B)
          : Math.abs(srcOffAxis) <= MAX_SOURCE_HUE_TANGENT * Math.max(0, srcDelta)
      );
      if (chroma <= envelope || sourceChroma <= envelope) {
        stats.envelopeRejected += Number(hueMatches);
        continue;
      }
      if (!hueMatches) {
        stats.hueRejected++;
        continue;
      }
      const opacity = Math.min(opacityCap, delta / (inkChroma - target));
      const rr = unmixChannel(R, r, opacity), gg = unmixChannel(G, g, opacity), bb = unmixChannel(B, b, opacity);
      if (rr === R && gg === G && bb === B) continue;
      output ??= draft.data.slice();
      output[offset] = rr;
      output[offset + 1] = gg;
      output[offset + 2] = bb;
      stats.corrected++;
      stats.residualAfter += Number(project(output, offset) > stats.ringP99 + 18) - Number(residual);
    }
  }
  stats.residualAfter += stats.residualBefore;
  return applyOptionalShadow(output ? { ...draft, data: output } : draft);
}
