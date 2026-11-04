/**
 * Local (Python/native) cleanup and smoothing can erase fine texture it was never asked to touch. Where a changed,
 * textured tile keeps a damped but correlated copy of the input's detail band, the guard re-injects the input's
 * detail (gain-matched to the candidate's local tone) under the candidate's low band. Pixels whose small-scale low
 * band moved structurally (fringe removal, new edges, added shadows beyond a smooth tone gain) keep the candidate.
 * Only RGB of pixels the candidate already changed is touched; alpha and unchanged pixels are never written.
 */
import { GENERAL_IMAGE_DETAIL_LOSS_RATIO, binomialBlur, measureGeneralImageDetailTiles, type GeneralImageDetailTiles } from '@/lib/automation/generalImage/detailRetention';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageExperimentOutcome, GeneralImagePixels } from '@/lib/automation/generalImage/types';

export const LOCAL_DETAIL_GUARD_VERSION = 1;
/** A program that intends smoothing opts out by reporting this measurement as 1. */
export const LOCAL_DETAIL_GUARD_OPT_OUT = 'detailGuardOptOut';

export interface LocalDetailGuardOptions {
  /** Tiles at or below this candidate/input detail-energy ratio are fully restored; restoration fades out by ratio + 0.2. */
  readonly lossRatio?: number;
  /** Generative image services have no program report to opt out with; their fact omits the opt-out hint. */
  readonly optOutHint?: boolean;
}
export interface LocalDetailGuardMeasurements {
  readonly detailGuardVersion: number;
  readonly detailTilesMeasured: number;
  readonly detailRetainedPercentBefore: number;
  readonly detailRetainedPercentAfter: number;
  readonly detailLossTilesBefore: number;
  readonly detailLossTilesAfter: number;
  readonly detailTilesRestored: number;
}
export interface LocalDetailGuardResult {
  readonly pixels: Uint8Array;
  readonly restored: boolean;
  readonly measurements: LocalDetailGuardMeasurements;
  /** One sentence for the planner; empty when no changed textured tile was measured. */
  readonly fact: string;
}

const MIN_CORRELATION = 0.2, FULL_CORRELATION = 0.4;
// Small-scale luma residual after a smooth tone gain: below LOW is texture loss, above HIGH is a structural edit.
const STRUCTURE_LOW = 0.02, STRUCTURE_HIGH = 0.05;
const TONE_FLOOR = 0.02, MIN_GAIN = 0.25, MAX_GAIN = 2;
const WIDE_RADIUS = 5, WIDE_PASSES = 3;
// Program report bounds enforced by parseGeneralImageProgramReport.
const MAX_SUMMARY = 4000, MAX_MEASUREMENTS = 32;

function smoothstep(low: number, high: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}
function boxBlur(values: Float64Array, width: number, height: number, radius: number): Float64Array {
  const across = new Float64Array(values.length), output = new Float64Array(values.length), span = 2 * radius + 1;
  const clamp = (limit: number, value: number) => value < 0 ? 0 : value >= limit ? limit - 1 : value;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += values[row + clamp(width, k)]!;
    for (let x = 0; x < width; x++) {
      across[row + x] = sum / span;
      sum += values[row + clamp(width, x + radius + 1)]! - values[row + clamp(width, x - radius)]!;
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += across[clamp(height, k) * width + x]!;
    for (let y = 0; y < height; y++) {
      output[y * width + x] = sum / span;
      sum += across[clamp(height, y + radius + 1) * width + x]! - across[clamp(height, y - radius) * width + x]!;
    }
  }
  return output;
}
function tileWeights(tiles: GeneralImageDetailTiles, lossRatio: number): Float64Array {
  const weights = new Float64Array(tiles.measured.length);
  for (let cell = 0; cell < weights.length; cell++) if (tiles.measured[cell]) weights[cell] = (1 - smoothstep(lossRatio, lossRatio + 0.2, tiles.ratio[cell]!)) * smoothstep(MIN_CORRELATION, FULL_CORRELATION, tiles.correlation[cell]!);
  return weights;
}
/** 3x3 dilation, then a [1 2 1] feather, never below the tile's own weight. */
function featherGrid(weights: Float64Array, gw: number, gh: number): Float64Array {
  const dilated = new Float64Array(weights.length), feathered = new Float64Array(weights.length);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let peak = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < gh && xx >= 0 && xx < gw) peak = Math.max(peak, weights[yy * gw + xx]!); }
    dilated[y * gw + x] = peak;
  }
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let total = 0, sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || yy >= gh || xx < 0 || xx >= gw) continue;
      const weight = (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1);
      total += weight; sum += weight * dilated[yy * gw + xx]!;
    }
    feathered[y * gw + x] = Math.max(weights[y * gw + x]!, sum / total);
  }
  return feathered;
}
function retention(before: GeneralImageDetailTiles, after: GeneralImageDetailTiles, lossRatio: number) {
  let reference = 0, kept = 0, keptAfter = 0, lossBefore = 0, lossAfter = 0, measured = 0;
  for (let cell = 0; cell < before.measured.length; cell++) {
    if (!before.measured[cell]) continue;
    const energy = before.referenceEnergy[cell]!;
    measured++; reference += energy;
    kept += Math.min(energy, before.candidateEnergy[cell]!); keptAfter += Math.min(energy, after.candidateEnergy[cell]!);
    if (before.candidateEnergy[cell]! < lossRatio * energy) lossBefore++;
    if (after.candidateEnergy[cell]! < lossRatio * energy) lossAfter++;
  }
  const percent = (value: number) => measured === 0 ? 100 : Math.round(100 * value / reference);
  return { measured, before: percent(kept), after: percent(keptAfter), lossBefore, lossAfter };
}

/** `reference` is the experiment input (original source or the working input a repair started from). */
export function guardLocalDetail(reference: Uint8Array, candidate: Uint8Array, width: number, height: number, options: LocalDetailGuardOptions = {}): LocalDetailGuardResult {
  const lossRatio = options.lossRatio ?? GENERAL_IMAGE_DETAIL_LOSS_RATIO;
  if (!(lossRatio > 0 && lossRatio < 1)) throw new Error('Detail guard loss ratio must be between 0 and 1.');
  const tiles = measureGeneralImageDetailTiles(reference, candidate, width, height);
  const { tile, gridWidth: gw, gridHeight: gh } = tiles;
  const weights = tileWeights(tiles, lossRatio);
  let restoredTiles = 0, x0 = gw, y0 = gh, x1 = -1, y1 = -1;
  const grid = featherGrid(weights, gw, gh);
  // Feathering never spreads into a measured tile whose detail is decorrelated from the input: that is a replacement or removal.
  const cap = new Float64Array(grid.length).fill(1);
  for (let cell = 0; cell < grid.length; cell++) if (tiles.measured[cell]) { cap[cell] = smoothstep(MIN_CORRELATION, FULL_CORRELATION, tiles.correlation[cell]!); grid[cell] = Math.min(grid[cell]!, cap[cell]!); }
  for (let cell = 0; cell < grid.length; cell++) {
    if (weights[cell]! >= 0.5) restoredTiles++;
    if (grid[cell]! <= 0) continue;
    const x = cell % gw, y = (cell - x) / gw;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const output = new Uint8Array(candidate);
  if (x1 >= 0) {
    // Work on the affected tiles plus a two-tile margin that covers every blur's support.
    const left = Math.max(0, (x0 - 2) * tile), top = Math.max(0, (y0 - 2) * tile), right = Math.min(width, (x1 + 3) * tile), bottom = Math.min(height, (y1 + 3) * tile);
    const cw = right - left, ch = bottom - top, count = cw * ch;
    const plane = (bytes: Uint8Array, channel: number) => { const values = new Float64Array(count); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) values[y * cw + x] = bytes[((top + y) * width + left + x) * 4 + channel]! / 255; return values; };
    const lumaPlane = (bytes: Uint8Array) => { const r = plane(bytes, 0), g = plane(bytes, 1), b = plane(bytes, 2); for (let i = 0; i < count; i++) r[i] = 0.2126 * r[i]! + 0.7152 * g[i]! + 0.0722 * b[i]!; return r; };
    const wide = (values: Float64Array) => { let result = values; for (let pass = 0; pass < WIDE_PASSES; pass++) result = boxBlur(result, cw, ch, WIDE_RADIUS); return result; };
    const low = (values: Float64Array) => binomialBlur(binomialBlur(values, cw, ch), cw, ch);
    const referenceLuma = lumaPlane(reference), candidateLuma = lumaPlane(candidate);
    const referenceWide = wide(referenceLuma), candidateWide = wide(candidateLuma), referenceLow = low(referenceLuma), candidateLow = low(candidateLuma);
    const gain = new Float64Array(count), weight = new Float64Array(count);
    for (let y = 0; y < ch; y++) {
      const gy = Math.max(0, Math.min(gh - 1, (top + y + 0.5) / tile - 0.5)), ty0 = Math.floor(gy), ty1 = Math.min(gh - 1, ty0 + 1), fy = gy - ty0;
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x, offset = ((top + y) * width + left + x) * 4;
        if (reference[offset + 3] === 0 || reference[offset] === candidate[offset] && reference[offset + 1] === candidate[offset + 1] && reference[offset + 2] === candidate[offset + 2]) continue;
        const gx = Math.max(0, Math.min(gw - 1, (left + x + 0.5) / tile - 0.5)), tx0 = Math.floor(gx), tx1 = Math.min(gw - 1, tx0 + 1), fx = gx - tx0;
        const regional = Math.min(cap[Math.floor((top + y) / tile) * gw + Math.floor((left + x) / tile)]!, (grid[ty0 * gw + tx0]! * (1 - fx) + grid[ty0 * gw + tx1]! * fx) * (1 - fy) + (grid[ty1 * gw + tx0]! * (1 - fx) + grid[ty1 * gw + tx1]! * fx) * fy);
        if (regional <= 0) continue;
        const g = Math.max(MIN_GAIN, Math.min(MAX_GAIN, (candidateWide[i]! + TONE_FLOOR) / (referenceWide[i]! + TONE_FLOOR)));
        gain[i] = g;
        weight[i] = regional * (1 - smoothstep(STRUCTURE_LOW, STRUCTURE_HIGH, Math.abs(candidateLow[i]! - g * referenceLow[i]!)));
      }
    }
    for (let channel = 0; channel < 3; channel++) {
      const referencePlane = plane(reference, channel), candidatePlane = plane(candidate, channel);
      const referenceSmooth = low(referencePlane), candidateSmooth = low(candidatePlane);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        if (weight[i]! <= 0) continue;
        const value = candidatePlane[i]! + weight[i]! * (gain[i]! * (referencePlane[i]! - referenceSmooth[i]!) - (candidatePlane[i]! - candidateSmooth[i]!));
        output[((top + y) * width + left + x) * 4 + channel] = Math.round(255 * Math.max(0, Math.min(1, value)));
      }
    }
  }
  const restored = x1 >= 0 && output.some((value, index) => value !== candidate[index]);
  const stats = retention(tiles, restored ? measureGeneralImageDetailTiles(reference, output, width, height) : tiles, lossRatio);
  const measurements: LocalDetailGuardMeasurements = Object.freeze({ detailGuardVersion: LOCAL_DETAIL_GUARD_VERSION, detailTilesMeasured: stats.measured, detailRetainedPercentBefore: stats.before, detailRetainedPercentAfter: stats.after, detailLossTilesBefore: stats.lossBefore, detailLossTilesAfter: stats.lossAfter, detailTilesRestored: restored ? restoredTiles : 0 });
  const threshold = Math.round(lossRatio * 100);
  const fact = stats.measured === 0 ? '' : restored
    ? `Worker detail guard v${LOCAL_DETAIL_GUARD_VERSION}: changed textured areas kept ${stats.before}% of input fine detail (${stats.lossBefore}/${stats.measured} tiles below ${threshold}%); input detail was re-injected under the edit in ${measurements.detailTilesRestored} tiles, now ${stats.after}% retained (${stats.lossAfter} tiles below ${threshold}%).${options.optOutHint === false ? '' : ` Report ${LOCAL_DETAIL_GUARD_OPT_OUT}=1 only when smoothing is the intended edit.`}`
    : `Worker detail guard v${LOCAL_DETAIL_GUARD_VERSION}: changed textured areas kept ${stats.before}% of input fine detail (${stats.lossBefore}/${stats.measured} tiles below ${threshold}%); no restoration applied.`;
  return { pixels: output, restored, measurements, fact };
}

/** Applies the guard to a local experiment candidate against the pixels that experiment started from. */
export function applyLocalDetailGuard(outcome: GeneralImageExperimentOutcome, input: GeneralImagePixels, options: LocalDetailGuardOptions = {}): GeneralImageExperimentOutcome {
  if (outcome.kind !== 'candidate' || outcome.report.measurements[LOCAL_DETAIL_GUARD_OPT_OUT] === 1 || outcome.pixels.width !== input.width || outcome.pixels.height !== input.height) return outcome;
  const reference = decodeGeneralImagePixels(input), candidate = decodeGeneralImagePixels(outcome.pixels);
  if (!reference || !candidate) return outcome;
  const guarded = guardLocalDetail(reference, candidate, input.width, input.height, options);
  if (!guarded.fact) return outcome;
  const pixels = guarded.restored ? encodeGeneralImagePixels(input.width, input.height, guarded.pixels) : outcome.pixels;
  if (!pixels) return outcome;
  const room = MAX_SUMMARY - guarded.fact.length - 1, base = outcome.report.summary.length > room ? `${outcome.report.summary.slice(0, Math.max(0, room - 1))}…` : outcome.report.summary;
  const merged = { ...outcome.report.measurements, ...guarded.measurements };
  const measurements = Object.keys(merged).length <= MAX_MEASUREMENTS ? merged : outcome.report.measurements;
  return { ...outcome, pixels, report: { summary: `${base} ${guarded.fact}`, measurements } };
}

/**
 * Generative image-edit outputs (Gemini, OpenAI) after restoreGenerativeDetail: that pass keeps the model's pixels
 * wherever fine detail was strongly removed, treating removal as the edit. Damped-but-correlated texture (hair, leather,
 * fabric under a recolor) is softening, not an edit, so the same guard re-injects it. `source` is the request source;
 * pixels outside the mask or alpha-zero were already restored to it and are never touched. Returns the measurements
 * the worker's 32-key bound leaves room for alongside carrier, frame-mapping, restoration and best-of keys.
 */
export function guardGenerativeDetail(source: Uint8Array, candidate: Uint8Array, width: number, height: number): Readonly<{ pixels: Uint8Array; fact: string; measurements: Readonly<Record<string, number>> }> {
  const guarded = guardLocalDetail(source, candidate, width, height, { optOutHint: false });
  if (!guarded.fact) return { pixels: candidate, fact: '', measurements: {} };
  const m = guarded.measurements;
  return { pixels: guarded.pixels, fact: guarded.fact, measurements: Object.freeze({ detailGuardVersion: m.detailGuardVersion, detailTilesMeasured: m.detailTilesMeasured, detailRetainedPercentBefore: m.detailRetainedPercentBefore, detailRetainedPercentAfter: m.detailRetainedPercentAfter, detailTilesRestored: m.detailTilesRestored }) };
}
