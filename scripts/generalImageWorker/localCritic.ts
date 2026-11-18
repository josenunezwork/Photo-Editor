/**
 * Deterministic check of an image-service result on the worker, run before the result leaves it and before any paid review.
 *
 * It measures the defects image models commonly add — padding or letterbox bands, a baked transparency checkerboard,
 * transparent holes, a blank frame, changes, colour cast and lost detail outside the allowed region — and repairs the ones
 * that have one safe answer: a padded frame whose content is the whole photo scaled down is cropped and scaled back so it
 * lines up with the photo again, and pixels outside the allowed region are restored by the caller's own mask rule. The
 * verdict is `broken` only for defects no prompt intends; a clean verdict never stands in for a review of the goal.
 */
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_LOCAL_CRITIC_SUMMARY_CHARACTERS,
  type GeneralImageLocalCriticDefect,
  type GeneralImageLocalCriticReport,
  type GeneralImageLocalCriticRepair,
} from '@/lib/automation/generalImage/localCriticTypes';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

type Pixels = Pick<GeneralImagePixels, 'width' | 'height' | 'rgbaBase64'>;

/** Per-channel difference above which a pixel counts as changed; JPEG-grade noise from a provider stays below it. */
const CHANGED_DELTA = 12;
/** A frame line must be this uniform: share of its pixels within the band tolerance. */
const BAND_LINE_SHARE = 0.97;
const BAND_TOLERANCE = 10;
/** A band thinner than this is ordinary edge content, not padding. */
const BAND_MIN_FRACTION = 0.004;
const BAND_MAX_FRACTION = 0.45;
/** The cropped-back frame must line up with the photo far better than the padded one did. */
const FRAME_ALIGNMENT_GAIN = 0.6;
const FRAME_ALIGNMENT_MIN_DROP = 3;
const ALIGNMENT_GRID = 32;
/** Share of the image a new checkerboard must cover to count as baked transparency. */
const CHECKER_BROKEN_FRACTION = 0.01;
const ALPHA_LOST_FRACTION = 0.01;
const CAST_DRIFT_LEVELS = 6;
const DETAIL_LOSS_RATIO = 0.7;
const BLANK_STDDEV = 2;
const BLANK_SOURCE_STDDEV = 10;

export interface GeneralImageLocalCriticInput {
  /** The pixels the edit started from, at result size. */
  readonly source: Pixels;
  /** The provider's result before any repair. */
  readonly result: Pixels;
  /** The region the edit may change, restored outside by `restore`; null when the whole image may change. */
  readonly mask: Pixels | null;
  /** The caller's own outside-region rule, applied after the frame repair; null when it cannot apply. */
  readonly restore?: (pixels: GeneralImagePixels) => GeneralImagePixels | null;
}

export interface GeneralImageLocalCriticOutcome {
  readonly pixels: GeneralImagePixels;
  readonly report: GeneralImageLocalCriticReport;
}

interface Bands { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number }

const luminance = (bytes: Uint8Array, offset: number): number => 0.299 * bytes[offset]! + 0.587 * bytes[offset + 1]! + 0.114 * bytes[offset + 2]!;
const round = (value: number, places = 4): number => { const scale = 10 ** places; return Math.round(value * scale) / scale; };

/**
 * Marks pixels that belong to a run-length checkerboard along rows: neutral runs of 4–64 px alternating between two grey
 * levels 12–120 apart with matching lengths, the pattern image models paint when asked for transparency.
 */
export function generalImageCheckerMask(bytes: Uint8Array, width: number, height: number): Uint8Array {
  const marks = new Uint8Array(width * height);
  const starts: number[] = [], lengths: number[] = [], levels: number[] = [];
  for (let y = 0; y < height; y++) {
    starts.length = 0; lengths.length = 0; levels.length = 0;
    let x = 0;
    while (x < width) {
      const offset = (y * width + x) * 4;
      const r = bytes[offset]!, g = bytes[offset + 1]!, b = bytes[offset + 2]!, a = bytes[offset + 3]!;
      const neutral = a >= 200 && Math.max(r, g, b) - Math.min(r, g, b) <= 8;
      if (!neutral) { starts.push(x); lengths.push(1); levels.push(-1); x++; continue; }
      const level = luminance(bytes, offset);
      let end = x + 1;
      while (end < width) {
        const next = (y * width + end) * 4;
        const nr = bytes[next]!, ng = bytes[next + 1]!, nb = bytes[next + 2]!;
        if (bytes[next + 3]! < 200 || Math.max(nr, ng, nb) - Math.min(nr, ng, nb) > 8 || Math.abs(luminance(bytes, next) - level) > 4) break;
        end++;
      }
      starts.push(x); lengths.push(end - x); levels.push(level); x = end;
    }
    for (let index = 0; index < starts.length; index++) {
      const length = lengths[index]!, level = levels[index]!;
      if (level < 0 || length < 4 || length > 64) continue;
      const alternates = (other: number): boolean => {
        if (other < 0 || other >= starts.length) return false;
        const otherLevel = levels[other]!, otherLength = lengths[other]!, gap = Math.abs(otherLevel - level);
        return otherLevel >= 0 && gap >= 12 && gap <= 120 && Math.abs(otherLength - length) <= Math.max(2, 0.15 * length);
      };
      // An edge run of the row may meet content or the border on one side, so one alternating neighbour is enough there.
      const before = alternates(index - 1), after = alternates(index + 1);
      const edge = index === 0 || index === starts.length - 1 || levels[index - 1]! < 0 || levels[index + 1]! < 0;
      if (before && after || edge && (before || after)) marks.fill(1, y * width + starts[index]!, y * width + starts[index]! + length);
    }
  }
  return marks;
}

/** True when a row or column of the result is padding: one flat colour, transparent, or checkerboard, and unlike the source. */
function padLine(result: Uint8Array, source: Uint8Array, checker: Uint8Array, offsets: (index: number) => number, count: number): boolean {
  let r = 0, g = 0, b = 0, transparent = 0, checkered = 0, difference = 0;
  for (let index = 0; index < count; index++) {
    const pixel = offsets(index), offset = pixel * 4;
    r += result[offset]!; g += result[offset + 1]!; b += result[offset + 2]!;
    if (result[offset + 3]! < 16) transparent++;
    if (checker[pixel]) checkered++;
    difference += Math.max(Math.abs(result[offset]! - source[offset]!), Math.abs(result[offset + 1]! - source[offset + 1]!), Math.abs(result[offset + 2]! - source[offset + 2]!), Math.abs(result[offset + 3]! - source[offset + 3]!));
  }
  if (difference / count < 8) return false;
  if (transparent >= BAND_LINE_SHARE * count || checkered >= 0.9 * count) return true;
  r /= count; g /= count; b /= count;
  let flat = 0;
  for (let index = 0; index < count; index++) {
    const offset = offsets(index) * 4;
    if (Math.abs(result[offset]! - r) <= BAND_TOLERANCE && Math.abs(result[offset + 1]! - g) <= BAND_TOLERANCE && Math.abs(result[offset + 2]! - b) <= BAND_TOLERANCE) flat++;
  }
  return flat >= BAND_LINE_SHARE * count;
}

/** Thickness of the padding band on each side of the result, zero where it is thinner than ordinary edge content. */
export function measureGeneralImageFrameBands(result: Uint8Array, source: Uint8Array, width: number, height: number, checker = generalImageCheckerMask(result, width, height)): Bands {
  const row = (y: number) => padLine(result, source, checker, x => y * width + x, width);
  const column = (x: number) => padLine(result, source, checker, y => y * width + x, height);
  const run = (limit: number, test: (index: number) => boolean): number => { let index = 0; while (index < limit && test(index)) index++; return index; };
  const maxRows = Math.floor(BAND_MAX_FRACTION * height), maxColumns = Math.floor(BAND_MAX_FRACTION * width);
  const minRows = Math.max(2, Math.ceil(BAND_MIN_FRACTION * height)), minColumns = Math.max(2, Math.ceil(BAND_MIN_FRACTION * width));
  const keep = (value: number, minimum: number, maximum: number) => value >= minimum && value < maximum ? value : 0;
  return {
    top: keep(run(maxRows, y => row(y)), minRows, maxRows),
    bottom: keep(run(maxRows, y => row(height - 1 - y)), minRows, maxRows),
    left: keep(run(maxColumns, x => column(x)), minColumns, maxColumns),
    right: keep(run(maxColumns, x => column(width - 1 - x)), minColumns, maxColumns),
  };
}

/** Bilinear resample of a rectangle of `bytes` to a full `width` x `height` frame. */
function resampleRect(bytes: Uint8Array, width: number, height: number, left: number, top: number, rectWidth: number, rectHeight: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const scaleX = rectWidth / width, scaleY = rectHeight / height;
  for (let y = 0; y < height; y++) {
    const sy = Math.min(rectHeight - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(rectHeight - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(rectWidth - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(rectWidth - 1, x0 + 1), fx = sx - x0;
      const a = ((top + y0) * width + left + x0) * 4, b = ((top + y0) * width + left + x1) * 4, c = ((top + y1) * width + left + x0) * 4, d = ((top + y1) * width + left + x1) * 4;
      const target = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel++) {
        const upper = bytes[a + channel]! * (1 - fx) + bytes[b + channel]! * fx, lower = bytes[c + channel]! * (1 - fx) + bytes[d + channel]! * fx;
        out[target + channel] = Math.round(upper * (1 - fy) + lower * fy);
      }
    }
  }
  return out;
}

/** Mean luminance on a coarse grid over a rectangle; how well two views line up is the mean absolute difference of their grids. */
function luminanceGrid(bytes: Uint8Array, width: number, left: number, top: number, rectWidth: number, rectHeight: number): Float64Array {
  const grid = new Float64Array(ALIGNMENT_GRID * ALIGNMENT_GRID), counts = new Float64Array(grid.length);
  const step = Math.max(1, Math.floor(Math.min(rectWidth, rectHeight) / (ALIGNMENT_GRID * 8)));
  for (let y = 0; y < rectHeight; y += step) {
    const cellY = Math.min(ALIGNMENT_GRID - 1, Math.floor(y * ALIGNMENT_GRID / rectHeight));
    for (let x = 0; x < rectWidth; x += step) {
      const cell = cellY * ALIGNMENT_GRID + Math.min(ALIGNMENT_GRID - 1, Math.floor(x * ALIGNMENT_GRID / rectWidth));
      grid[cell]! += luminance(bytes, ((top + y) * width + left + x) * 4); counts[cell]!++;
    }
  }
  for (let cell = 0; cell < grid.length; cell++) grid[cell] = counts[cell]! > 0 ? grid[cell]! / counts[cell]! : 0;
  return grid;
}
const gridDistance = (a: Float64Array, b: Float64Array): number => { let sum = 0; for (let index = 0; index < a.length; index++) sum += Math.abs(a[index]! - b[index]!); return sum / a.length; };

interface FrameAssessment { readonly bands: Bands; readonly repaired: Uint8Array | null; readonly aspectError: number; readonly alignmentInPlace: number; readonly alignmentAfter: number }

/**
 * A banded result is padding when its inner rectangle, scaled back to the full frame, lines up with the source far better
 * than the same rectangle does where it stands: the model drew the whole photo smaller, and that rectangle is the repair.
 * Content that already lines up in place (a subject kept where it was on a new backdrop) is never moved. Alignment decides,
 * not aspect, because a photo letterboxed inside a square output and stretched back is scaled unevenly yet still lines up.
 * Bands that fail the alignment test are left alone as content (a new white backdrop looks the same at the edge).
 */
function assessFrame(result: Uint8Array, source: Uint8Array, width: number, height: number, checker: Uint8Array): FrameAssessment {
  const bands = measureGeneralImageFrameBands(result, source, width, height, checker);
  const none = { bands, repaired: null, aspectError: 0, alignmentInPlace: 0, alignmentAfter: 0 };
  if (bands.top + bands.bottom + bands.left + bands.right === 0) return none;
  const rectWidth = width - bands.left - bands.right, rectHeight = height - bands.top - bands.bottom;
  if (rectWidth < 2 || rectHeight < 2) return none;
  const aspectError = Math.abs((rectWidth / rectHeight) / (width / height) - 1);
  const scaled = resampleRect(result, width, height, bands.left, bands.top, rectWidth, rectHeight);
  const alignmentInPlace = gridDistance(luminanceGrid(result, width, bands.left, bands.top, rectWidth, rectHeight), luminanceGrid(source, width, bands.left, bands.top, rectWidth, rectHeight));
  const alignmentAfter = gridDistance(luminanceGrid(scaled, width, 0, 0, width, height), luminanceGrid(source, width, 0, 0, width, height));
  const padding = alignmentAfter <= FRAME_ALIGNMENT_GAIN * alignmentInPlace && alignmentInPlace - alignmentAfter >= FRAME_ALIGNMENT_MIN_DROP;
  return { bands, repaired: padding ? scaled : null, aspectError, alignmentInPlace, alignmentAfter };
}

const luminanceStdDev = (bytes: Uint8Array): number => {
  let sum = 0, squares = 0, count = 0;
  const stride = Math.max(4, Math.floor(bytes.length / 4 / 250_000) * 4);
  for (let offset = 0; offset < bytes.length; offset += stride) { const value = luminance(bytes, offset); sum += value; squares += value * value; count++; }
  const mean = sum / count;
  return Math.sqrt(Math.max(0, squares / count - mean * mean));
};

interface OutsideMeasurement { readonly changedFraction: number; readonly cast: readonly [number, number, number]; readonly detailRatio: number | null }

/** Change, mean signed colour shift and gradient energy ratio of `result` against `source` outside the allowed region. */
function measureOutside(result: Uint8Array, source: Uint8Array, support: Uint8Array, width: number, height: number): OutsideMeasurement | null {
  let outside = 0, changed = 0, red = 0, green = 0, blue = 0, resultEnergy = 0, sourceEnergy = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = y * width + x, offset = pixel * 4;
    if (support[offset + 3]! !== 0) continue;
    outside++;
    const dr = result[offset]! - source[offset]!, dg = result[offset + 1]! - source[offset + 1]!, db = result[offset + 2]! - source[offset + 2]!;
    red += dr; green += dg; blue += db;
    if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db), Math.abs(result[offset + 3]! - source[offset + 3]!)) > CHANGED_DELTA) changed++;
    if (x + 1 < width && y + 1 < height && support[offset + 7]! === 0 && support[offset + width * 4 + 3]! === 0) {
      const here = luminance(result, offset), there = luminance(source, offset);
      resultEnergy += Math.abs(luminance(result, offset + 4) - here) + Math.abs(luminance(result, offset + width * 4) - here);
      sourceEnergy += Math.abs(luminance(source, offset + 4) - there) + Math.abs(luminance(source, offset + width * 4) - there);
    }
  }
  if (outside === 0) return null;
  return { changedFraction: changed / outside, cast: [red / outside, green / outside, blue / outside], detailRatio: sourceEnergy > outside ? resultEnergy / sourceEnergy : null };
}

function countChanged(result: Uint8Array, source: Uint8Array, checker: Uint8Array, sourceChecker: Uint8Array): Readonly<{ changed: number; checker: number; alphaLost: number }> {
  let changed = 0, checkered = 0, alphaLost = 0;
  for (let pixel = 0, offset = 0; offset < result.length; pixel++, offset += 4) {
    const delta = Math.max(Math.abs(result[offset]! - source[offset]!), Math.abs(result[offset + 1]! - source[offset + 1]!), Math.abs(result[offset + 2]! - source[offset + 2]!), Math.abs(result[offset + 3]! - source[offset + 3]!));
    if (delta <= CHANGED_DELTA) continue;
    changed++;
    if (checker[pixel] && !sourceChecker[pixel]) checkered++;
    if (source[offset + 3]! >= 250 && result[offset + 3]! <= 16) alphaLost++;
  }
  return { changed, checker: checkered, alphaLost };
}

const percent = (value: number): string => `${(100 * value).toFixed(1)}%`;

/**
 * Checks one result and returns the repaired pixels with the report; null when the result, source or mask cannot be read at
 * the same size, in which case the caller keeps its own path unchanged.
 */
export function runGeneralImageLocalCritic(input: GeneralImageLocalCriticInput): GeneralImageLocalCriticOutcome | null {
  const { width, height } = input.source;
  if (input.result.width !== width || input.result.height !== height || input.mask && (input.mask.width !== width || input.mask.height !== height)) return null;
  const source = decodeGeneralImagePixels(input.source), raw = decodeGeneralImagePixels(input.result), support = input.mask ? decodeGeneralImagePixels(input.mask) : null;
  if (!source || !raw || input.mask && !support) return null;
  const defects = new Set<GeneralImageLocalCriticDefect>(), repairs: GeneralImageLocalCriticRepair[] = [], notes: string[] = [];
  const measurements: Record<string, number> = {};
  const total = width * height;

  const sourceChecker = generalImageCheckerMask(source, width, height);
  const rawChecker = generalImageCheckerMask(raw, width, height);
  const frame = assessFrame(raw, source, width, height, rawChecker);
  const banded = frame.bands.top + frame.bands.right + frame.bands.bottom + frame.bands.left > 0;
  if (banded) {
    Object.assign(measurements, { frameTop: frame.bands.top, frameRight: frame.bands.right, frameBottom: frame.bands.bottom, frameLeft: frame.bands.left, frameAspectError: round(frame.aspectError), frameAlignmentInPlace: round(frame.alignmentInPlace, 2), frameAlignmentAfter: round(frame.alignmentAfter, 2) });
  }
  const sides = `${frame.bands.top} px top, ${frame.bands.right} right, ${frame.bands.bottom} bottom, ${frame.bands.left} left`;
  let working = raw;
  if (frame.repaired) {
    working = frame.repaired; defects.add('frame'); repairs.push('frame-cropped');
    notes.push(`The result was padded (${sides}); the padding was cropped and the photo scaled back into place.`);
  } else if (banded) notes.push(`The result has flat edge bands (${sides}) that are not a scaled-down photo; they were left as content.`);

  const outside = support ? measureOutside(working, source, support, width, height) : null;
  let pixels = encodeGeneralImagePixels(width, height, working);
  if (!pixels) return null;
  if (input.restore) { const restored = input.restore(pixels); if (!restored) return null; pixels = restored; }
  const final = input.restore ? decodeGeneralImagePixels(pixels) : working;
  if (!final || final.length !== source.length) return null;

  if (outside) {
    const cast = Math.max(...outside.cast.map(Math.abs));
    Object.assign(measurements, { outsideChangedFraction: round(outside.changedFraction), outsideCastDrift: round(cast, 2), ...(outside.detailRatio === null ? {} : { outsideDetailRatio: round(outside.detailRatio) }) });
    if (outside.changedFraction > 0) {
      defects.add('outside-change');
      if (input.restore) { repairs.push('outside-restored'); notes.push(`${percent(outside.changedFraction)} of the pixels outside the region had changed and were restored.`); }
    }
    // Restoring the outside cannot remove a cast the model also laid over the region, so a cast stays open after the repair.
    if (cast >= CAST_DRIFT_LEVELS) { defects.add('cast-drift'); notes.push(`The model shifted colour outside the region by up to ${cast.toFixed(1)} levels; the edited region may carry the same cast.`); }
    if (outside.detailRatio !== null && outside.detailRatio < DETAIL_LOSS_RATIO) { defects.add('softness'); notes.push(`Detail outside the region fell to ${percent(outside.detailRatio)} of the photo's before it was restored; the edited region may be as soft.`); }
  }

  const finalChecker = generalImageCheckerMask(final, width, height);
  const counts = countChanged(final, source, finalChecker, sourceChecker);
  const checkerFraction = counts.checker / total, alphaLostFraction = counts.alphaLost / total;
  const deviation = luminanceStdDev(final), sourceDeviation = luminanceStdDev(source);
  Object.assign(measurements, { changedFraction: round(counts.changed / total), checkerFraction: round(checkerFraction), alphaLostFraction: round(alphaLostFraction), luminanceStdDev: round(deviation, 2) });
  if (checkerFraction >= CHECKER_BROKEN_FRACTION) { defects.add('checkerboard'); notes.push(`${percent(checkerFraction)} of the result is a painted transparency checkerboard.`); }
  if (alphaLostFraction >= ALPHA_LOST_FRACTION) { defects.add('transparent'); notes.push(`${percent(alphaLostFraction)} of the photo's opaque pixels became transparent.`); }
  const blank = deviation < BLANK_STDDEV && sourceDeviation >= BLANK_SOURCE_STDDEV;
  if (blank) { defects.add('blank'); notes.push('The result is a single flat colour.'); }

  // Only defects no prompt intends refuse a result; the rest go to the paid critic exactly as before.
  const broken = checkerFraction >= CHECKER_BROKEN_FRACTION || blank;
  const open = [...defects].filter(defect => !(defect === 'frame' && frame.repaired) && !(defect === 'outside-change' && input.restore));
  const verdict: GeneralImageLocalCriticReport['verdict'] = broken ? 'broken' : open.length === 0 && !(banded && !frame.repaired) ? 'clean' : 'uncertain';
  const summary = (notes.length === 0 ? 'The local check found no frame, checkerboard, transparency or outside-region defect.' : notes.join(' ')).slice(0, GENERAL_IMAGE_LOCAL_CRITIC_SUMMARY_CHARACTERS);
  return { pixels, report: Object.freeze({ verdict, defects: Object.freeze([...defects]), repairs: Object.freeze(repairs), measurements: Object.freeze(measurements), summary }) };
}
