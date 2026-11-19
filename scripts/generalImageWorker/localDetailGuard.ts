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
import { classifyDetailRestorationIntent, isNoSourceRestoreIntent, type DetailRestorationIntent } from './generativeDetailRestoration';

export const LOCAL_DETAIL_GUARD_VERSION = 2;
/** A program that intends smoothing opts out by reporting this measurement as 1. */
export const LOCAL_DETAIL_GUARD_OPT_OUT = 'detailGuardOptOut';

export interface LocalDetailGuardOptions {
  /** Tiles at or below this candidate/input detail-energy ratio are fully restored; restoration fades out by ratio + 0.2. */
  readonly lossRatio?: number;
  /** Generative image services have no program report to opt out with; their fact omits the opt-out hint. */
  readonly optOutHint?: boolean;
  /** Optional RGBA or alpha8 target mask; nonzero pixels belong to the requested target. */
  readonly mask?: Uint8Array | null;
  /** Optional prompt, goal or summary text(s) used to classify the edit intent. */
  readonly prompt?: string | readonly (string | null | undefined)[];
  /** Optional explicit intent override. */
  readonly intent?: DetailRestorationIntent;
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
// Small-scale luma/RGB residual after a smooth tone gain: below LOW is texture loss, above HIGH is a structural edit.
const STRUCTURE_LOW = 0.02, STRUCTURE_HIGH = 0.05;
// Saturation drop (0..1) from source to candidate identifies removed coloured overlays/text even when luma barely moves.
const CHROMA_DROP_LOW = 0.04, CHROMA_DROP_HIGH = 0.08;
// Matches the 5-tap binomial blur half-width so referenceSmooth never leaks removed-edge halos 1-2 px into clean neighbours.
const STRUCTURAL_HALO_RADIUS = 2;
const TONE_FLOOR = 0.02, MIN_GAIN = 0.25, MAX_GAIN = 2;
const WIDE_RADIUS = 5, WIDE_PASSES = 3;
// Program report bounds enforced by parseGeneralImageProgramReport.
const MAX_SUMMARY = 4000, MAX_MEASUREMENTS = 32;

function dilateBinaryMask2D(inside: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const across = new Uint8Array(inside.length), output = new Uint8Array(inside.length);
  for (let y = 0; y < height; y++) {
    let count = 0;
    const base = y * width;
    for (let x = 0; x < Math.min(radius, width); x++) count += inside[base + x]!;
    for (let x = 0; x < width; x++) {
      if (x + radius < width) count += inside[base + x + radius]!;
      if (x - radius - 1 >= 0) count -= inside[base + x - radius - 1]!;
      across[base + x] = count > 0 ? 1 : 0;
    }
  }
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = 0; y < Math.min(radius, height); y++) count += across[y * width + x]!;
    for (let y = 0; y < height; y++) {
      if (y + radius < height) count += across[(y + radius) * width + x]!;
      if (y - radius - 1 >= 0) count -= across[(y - radius - 1) * width + x]!;
      output[y * width + x] = count > 0 ? 1 : 0;
    }
  }
  return output;
}

function resolveGuardIntent(options: LocalDetailGuardOptions): DetailRestorationIntent | null {
  if (options.intent !== undefined) return options.intent;
  if (!options.prompt) return null;
  const texts = typeof options.prompt === 'string' ? [options.prompt] : options.prompt;
  return texts.some(value => typeof value === 'string' && value.trim().length > 0)
    ? classifyDetailRestorationIntent(...texts)
    : null;
}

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
  const mask = options.mask ?? null;
  const pixelCount = width * height;
  if (mask !== null && mask.length !== pixelCount && mask.length !== pixelCount * 4) {
    throw new Error('Detail guard mask dimensions are invalid.');
  }
  const maskIsRgba = mask !== null && mask.length === pixelCount * 4;
  const inTargetMask = (pixelIndex: number): boolean => mask !== null && (maskIsRgba ? mask[pixelIndex * 4 + 3]! > 0 : mask[pixelIndex]! >= 128);
  const intent = resolveGuardIntent(options);
  const suppressInTarget = intent !== null && isNoSourceRestoreIntent(intent);
  const tiles = measureGeneralImageDetailTiles(reference, candidate, width, height);
  const { tile, gridWidth: gw, gridHeight: gh } = tiles;
  const weights = tileWeights(tiles, lossRatio);
  let x0 = gw, y0 = gh, x1 = -1, y1 = -1;
  const grid = featherGrid(weights, gw, gh);
  // Feathering never spreads into a measured tile whose detail is decorrelated from the input: that is a replacement or removal.
  const cap = new Float64Array(grid.length).fill(1);
  for (let cell = 0; cell < grid.length; cell++) if (tiles.measured[cell]) { cap[cell] = smoothstep(MIN_CORRELATION, FULL_CORRELATION, tiles.correlation[cell]!); grid[cell] = Math.min(grid[cell]!, cap[cell]!); }
  if (!(suppressInTarget && mask === null)) {
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell]! <= 0) continue;
      const x = cell % gw, y = (cell - x) / gw;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const output = new Uint8Array(candidate);
  const restoredTileFlags = new Uint8Array(grid.length);
  if (x1 >= 0) {
    // Work on the affected tiles plus a two-tile margin that covers every blur's support.
    const left = Math.max(0, (x0 - 2) * tile), top = Math.max(0, (y0 - 2) * tile), right = Math.min(width, (x1 + 3) * tile), bottom = Math.min(height, (y1 + 3) * tile);
    const cw = right - left, ch = bottom - top, count = cw * ch;
    const plane = (bytes: Uint8Array, channel: number) => { const values = new Float64Array(count); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) values[y * cw + x] = bytes[((top + y) * width + left + x) * 4 + channel]! / 255; return values; };
    const wide = (values: Float64Array) => { let result = values; for (let pass = 0; pass < WIDE_PASSES; pass++) result = boxBlur(result, cw, ch, WIDE_RADIUS); return result; };
    const low = (values: Float64Array) => binomialBlur(binomialBlur(values, cw, ch), cw, ch);
    const refPlanes = [plane(reference, 0), plane(reference, 1), plane(reference, 2)] as const;
    const candPlanes = [plane(candidate, 0), plane(candidate, 1), plane(candidate, 2)] as const;
    const refSmoothPlanes = [low(refPlanes[0]), low(refPlanes[1]), low(refPlanes[2])] as const;
    const candSmoothPlanes = [low(candPlanes[0]), low(candPlanes[1]), low(candPlanes[2])] as const;
    const referenceLuma = new Float64Array(count), candidateLuma = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      referenceLuma[i] = 0.2126 * refPlanes[0][i]! + 0.7152 * refPlanes[1][i]! + 0.0722 * refPlanes[2][i]!;
      candidateLuma[i] = 0.2126 * candPlanes[0][i]! + 0.7152 * candPlanes[1][i]! + 0.0722 * candPlanes[2][i]!;
    }
    const referenceWide = wide(referenceLuma), candidateWide = wide(candidateLuma), referenceLow = low(referenceLuma), candidateLow = low(candidateLuma);
    const gain = new Float64Array(count), weight = new Float64Array(count);
    const structuralResidual = new Float64Array(count), chromaDrop = new Float64Array(count);
    const structuralSeed = new Uint8Array(count);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x, globalPixel = (top + y) * width + left + x, offset = globalPixel * 4;
        if (reference[offset + 3] === 0 || reference[offset] === candidate[offset] && reference[offset + 1] === candidate[offset + 1] && reference[offset + 2] === candidate[offset + 2]) continue;
        const g = Math.max(MIN_GAIN, Math.min(MAX_GAIN, (candidateWide[i]! + TONE_FLOOR) / (referenceWide[i]! + TONE_FLOOR)));
        gain[i] = g;
        const lumaRes = Math.abs(candidateLow[i]! - g * referenceLow[i]!);
        const rgbRes = Math.max(
          Math.abs(candSmoothPlanes[0][i]! - g * refSmoothPlanes[0][i]!),
          Math.abs(candSmoothPlanes[1][i]! - g * refSmoothPlanes[1][i]!),
          Math.abs(candSmoothPlanes[2][i]! - g * refSmoothPlanes[2][i]!),
        );
        const res = Math.max(lumaRes, rgbRes);
        structuralResidual[i] = res;
        const refSat = Math.max(refPlanes[0][i]!, refPlanes[1][i]!, refPlanes[2][i]!) - Math.min(refPlanes[0][i]!, refPlanes[1][i]!, refPlanes[2][i]!);
        const candSat = Math.max(candPlanes[0][i]!, candPlanes[1][i]!, candPlanes[2][i]!) - Math.min(candPlanes[0][i]!, candPlanes[1][i]!, candPlanes[2][i]!);
        const drop = Math.max(0, refSat - candSat);
        chromaDrop[i] = drop;
        if (res >= STRUCTURE_HIGH || drop >= CHROMA_DROP_HIGH) structuralSeed[i] = 1;
      }
    }
    const nearStructural = dilateBinaryMask2D(structuralSeed, cw, ch, STRUCTURAL_HALO_RADIUS);
    for (let y = 0; y < ch; y++) {
      const gy = Math.max(0, Math.min(gh - 1, (top + y + 0.5) / tile - 0.5)), ty0 = Math.floor(gy), ty1 = Math.min(gh - 1, ty0 + 1), fy = gy - ty0;
      const cellY = Math.floor((top + y) / tile) * gw;
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x, globalPixel = (top + y) * width + left + x, offset = globalPixel * 4;
        if (reference[offset + 3] === 0 || reference[offset] === candidate[offset] && reference[offset + 1] === candidate[offset + 1] && reference[offset + 2] === candidate[offset + 2]) continue;
        if ((suppressInTarget && inTargetMask(globalPixel)) || nearStructural[i] !== 0) continue;
        const gx = Math.max(0, Math.min(gw - 1, (left + x + 0.5) / tile - 0.5)), tx0 = Math.floor(gx), tx1 = Math.min(gw - 1, tx0 + 1), fx = gx - tx0;
        const cell = cellY + Math.floor((left + x) / tile);
        const regional = Math.min(cap[cell]!, (grid[ty0 * gw + tx0]! * (1 - fx) + grid[ty0 * gw + tx1]! * fx) * (1 - fy) + (grid[ty1 * gw + tx0]! * (1 - fx) + grid[ty1 * gw + tx1]! * fx) * fy);
        if (regional <= 0) continue;
        const w = regional * (1 - smoothstep(STRUCTURE_LOW, STRUCTURE_HIGH, structuralResidual[i]!)) * (1 - smoothstep(CHROMA_DROP_LOW, CHROMA_DROP_HIGH, chromaDrop[i]!));
        if (w <= 0) continue;
        weight[i] = w;
        if (weights[cell]! >= 0.5) restoredTileFlags[cell] = 1;
      }
    }
    for (let channel = 0; channel < 3; channel++) {
      const referencePlane = refPlanes[channel]!, candidatePlane = candPlanes[channel]!;
      const referenceSmooth = refSmoothPlanes[channel]!, candidateSmooth = candSmoothPlanes[channel]!;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        if (weight[i]! <= 0) continue;
        const value = candidatePlane[i]! + weight[i]! * (gain[i]! * (referencePlane[i]! - referenceSmooth[i]!) - (candidatePlane[i]! - candidateSmooth[i]!));
        output[((top + y) * width + left + x) * 4 + channel] = Math.round(255 * Math.max(0, Math.min(1, value)));
      }
    }
  }
  let restoredTiles = 0;
  for (let cell = 0; cell < restoredTileFlags.length; cell++) restoredTiles += restoredTileFlags[cell]!;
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
  const extraPrompts = options.prompt === undefined ? [] : typeof options.prompt === 'string' ? [options.prompt] : [...options.prompt];
  const prompt = [...extraPrompts, outcome.report.summary];
  // Local recolour helpers report recoloredPixels; honour that measurement alongside request/summary intent.
  const intent = options.intent ?? ((outcome.report.measurements.recoloredPixels ?? 0) > 0 ? 'recolor' : undefined);
  const guarded = guardLocalDetail(reference, candidate, input.width, input.height, { ...options, prompt, ...(intent ? { intent } : {}) });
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
 * fabric under a mild tone shift) is softening, not an edit, so the same guard re-injects it, except inside the target
 * mask for removal, uniform-fill, recolour, and interior-recess/relighting intents or where a pixel belongs to a removed
 * target. `source` is the request source; pixels outside the mask or alpha-zero were already restored to it and are
 * never touched. Returns the measurements the worker's 32-key bound leaves room for alongside carrier, frame-mapping,
 * restoration and best-of keys.
 */
export function guardGenerativeDetail(source: Uint8Array, candidate: Uint8Array, width: number, height: number, options: Pick<LocalDetailGuardOptions, 'mask' | 'prompt' | 'intent'> = {}): Readonly<{ pixels: Uint8Array; fact: string; measurements: Readonly<Record<string, number>> }> {
  const guarded = guardLocalDetail(source, candidate, width, height, { ...options, optOutHint: false });
  if (!guarded.fact) return { pixels: candidate, fact: '', measurements: {} };
  const m = guarded.measurements;
  return { pixels: guarded.pixels, fact: guarded.fact, measurements: Object.freeze({ detailGuardVersion: m.detailGuardVersion, detailTilesMeasured: m.detailTilesMeasured, detailRetainedPercentBefore: m.detailRetainedPercentBefore, detailRetainedPercentAfter: m.detailRetainedPercentAfter, detailTilesRestored: m.detailTilesRestored }) };
}
