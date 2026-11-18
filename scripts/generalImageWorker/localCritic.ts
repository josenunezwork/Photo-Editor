/**
 * Deterministic check of an image-service result on the worker, run before the result leaves it and before any paid review.
 *
 * It measures the defects image models commonly add — padding or letterbox bands, a painted transparency checkerboard,
 * transparent holes, a blank frame, changes, colour cast and lost detail outside the allowed region. It changes pixels in
 * one case only: a padded frame whose content is the whole photo drawn smaller is cropped and scaled back into place, and
 * only when the request is known not to have asked for any framing (a requested border, mat, letterbox or zoom-out looks
 * exactly like padding). Pixels outside the allowed region are restored by the caller's own mask rule. The verdict is
 * `broken` only for a painted checkerboard or an accidental blank; a clean verdict never stands in for a review of the goal.
 *
 * Measurements run on a point-sampled copy of at most about one megapixel, so a full-size draft costs a fraction of a
 * second; the crop itself, when it happens, runs at full resolution. The source's analysis is cached, since every result
 * of a task is checked against the same source.
 */
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageFlatFillIntent } from '@/lib/automation/generalImage/flatFillIntent';
import {
  GENERAL_IMAGE_LOCAL_CRITIC_SUMMARY_CHARACTERS,
  type GeneralImageLocalCriticDefect,
  type GeneralImageLocalCriticReport,
  type GeneralImageLocalCriticRepair,
} from '@/lib/automation/generalImage/localCriticTypes';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

type Pixels = Pick<GeneralImagePixels, 'width' | 'height' | 'rgbaBase64'>;

/**
 * Whether the request asked for framing. `unknown` (an older page, or a path that does not say) is treated like
 * `intended`: a frame is reported, never cropped.
 */
export type GeneralImageFrameIntent = 'not-intended' | 'intended' | 'unknown';

/** Words that ask for a frame, border, letterbox, a squarer or wider canvas, or room around the subject. Over-matching only costs a crop. */
const FRAMING_WORDS = /\b(?:re)?fram(?:e|ed|es|ing)\b|\bborders?\b|\bbordered\b|\bmat(?:s|te|ted)?\b|\bletter-?box(?:ed|ing)?\b|\bpillar-?box(?:ed|ing)?\b|\bbars?\b|\bpad(?:s|ded|ding)?\b|\bsquare\b|\bzoom(?:ed|ing|s)?\s+out\b|\broom\b|\bmargins?\b|\bcanvas\b|\bextend(?:s|ed|ing)?\b|\bextension\b|\bexpand(?:s|ed|ing)?\b|\bout-?paint(?:s|ed|ing)?\b|\bwiden(?:s|ed|ing)?\b|\bwider\b|\bwhitespace\b|\bwhite space\b/i;

/** Conservative English check of an image prompt: true when it may have asked for framing. */
export function generalImageFramingRequested(prompt: string): boolean {
  return FRAMING_WORDS.test(prompt);
}

/**
 * The frame intent of a prompt. The word check only reads English, so a prompt
 * written with letters outside ASCII is `unknown` (report, never crop) rather
 * than `not-intended`.
 */
export function generalImageFrameIntentOf(prompt: string): GeneralImageFrameIntent {
  if (generalImageFramingRequested(prompt)) return 'intended';
  return /[^\p{ASCII}]/u.test(prompt) && /\p{L}/u.test(prompt.replace(/\p{ASCII}/gu, '')) ? 'unknown' : 'not-intended';
}

/** Per-channel difference above which a pixel counts as changed; JPEG-grade noise from a provider stays below it. */
const CHANGED_DELTA = 12;
/** Measurements run on a point-sampled copy of at most this many pixels. */
const ANALYSIS_PIXELS = 1_048_576;
/** A frame line must be this uniform: share of its pixels within the band tolerance. */
const BAND_LINE_SHARE = 0.97;
const BAND_TOLERANCE = 10;
/** A band thinner than this is ordinary edge content, not padding. */
const BAND_MIN_FRACTION = 0.004;
const BAND_MAX_FRACTION = 0.45;
/** The cropped-back frame must line up with the photo far better than the same rectangle does in place. */
const FRAME_ALIGNMENT_GAIN = 0.6;
const FRAME_ALIGNMENT_MIN_DROP = 3;
const ALIGNMENT_GRID = 32;
/**
 * A painted checkerboard is square cells alternating along both rows and columns between the grey pairs editors use to
 * show transparency (white/#CCC, #CCC/#999, #999/#666, white/#E6E6E6). A real stripe, fence or tiled floor fails one of these.
 */
const PAINTED_PAIRS: readonly (readonly [number, number])[] = [[255, 204], [204, 153], [153, 102], [255, 230]];
const PAIR_TOLERANCE = 8;
const CHECKER_MIN_RUN = 3;
const CHECKER_MAX_RUN = 64;
/** Refusal needs a large painted area, most of what changed; a smaller one is reported as uncertain. */
const CHECKER_BROKEN_FRACTION = 0.05;
const CHECKER_BROKEN_CHANGED_SHARE = 0.25;
const CHECKER_REPORTED_FRACTION = 0.01;
const ALPHA_LOST_FRACTION = 0.01;
const CAST_DRIFT_LEVELS = 6;
const DETAIL_LOSS_RATIO = 0.7;
const BLANK_STDDEV = 2;
const BLANK_SOURCE_STDDEV = 10;
const SOURCE_CACHE_ENTRIES = 4;

export interface GeneralImageLocalCriticInput {
  /** The pixels the edit started from, at result size. */
  readonly source: Pixels;
  /** The provider's result before any repair. */
  readonly result: Pixels;
  /** The region the edit may change, restored outside by `restore`; null when the whole image may change. */
  readonly mask: Pixels | null;
  /** The caller's own outside-region rule, applied after any frame repair. */
  readonly restore?: (pixels: GeneralImagePixels) => GeneralImagePixels | null;
  /** Defaults to `unknown`, which never crops. */
  readonly frameIntent?: GeneralImageFrameIntent;
  /** Defaults to `unknown`, which reports a flat result for review. */
  readonly flatFillIntent?: GeneralImageFlatFillIntent;
}

export interface GeneralImageLocalCriticOutcome {
  readonly pixels: GeneralImagePixels;
  readonly report: GeneralImageLocalCriticReport;
}

interface Bands { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number }
interface Sampled { readonly bytes: Uint8Array; readonly width: number; readonly height: number }

const luminance = (bytes: Uint8Array, offset: number): number => 0.299 * bytes[offset]! + 0.587 * bytes[offset + 1]! + 0.114 * bytes[offset + 2]!;
const round = (value: number, places = 4): number => { const scale = 10 ** places; return Math.round(value * scale) / scale; };
const percent = (value: number): string => `${(100 * value).toFixed(1)}%`;
const factorFor = (width: number, height: number): number => Math.max(1, Math.ceil(Math.sqrt(width * height / ANALYSIS_PIXELS)));

/** Every `factor`-th pixel along both axes; point sampling keeps painted cell edges and band edges sharp. */
function sample(bytes: Uint8Array, width: number, height: number, factor: number): Sampled {
  if (factor === 1) return { bytes, width, height };
  const sampledWidth = Math.ceil(width / factor), sampledHeight = Math.ceil(height / factor), out = new Uint8Array(sampledWidth * sampledHeight * 4);
  for (let y = 0; y < sampledHeight; y++) for (let x = 0; x < sampledWidth; x++) out.set(bytes.subarray(((y * factor) * width + x * factor) * 4, ((y * factor) * width + x * factor) * 4 + 4), (y * sampledWidth + x) * 4);
  return { bytes: out, width: sampledWidth, height: sampledHeight };
}

const paintedPair = (a: number, b: number): boolean => {
  const high = Math.max(a, b), low = Math.min(a, b);
  return PAINTED_PAIRS.some(([pairHigh, pairLow]) => Math.abs(high - pairHigh) <= PAIR_TOLERANCE && Math.abs(low - pairLow) <= PAIR_TOLERANCE);
};

/**
 * Run lengths of painted-checker runs along one axis (0 where none): neutral runs alternating with a neighbour run of a
 * painted partner grey and matching length.
 */
function checkerRuns(bytes: Uint8Array, width: number, height: number, alongRows: boolean): Uint8Array {
  const runs = new Uint8Array(width * height);
  const lines = alongRows ? height : width, length = alongRows ? width : height;
  const pixelAt = (line: number, index: number) => alongRows ? line * width + index : index * width + line;
  const starts: number[] = [], lengths: number[] = [], levels: number[] = [];
  for (let line = 0; line < lines; line++) {
    starts.length = 0; lengths.length = 0; levels.length = 0;
    let index = 0;
    while (index < length) {
      const offset = pixelAt(line, index) * 4;
      const r = bytes[offset]!, g = bytes[offset + 1]!, b = bytes[offset + 2]!;
      if (bytes[offset + 3]! < 200 || Math.max(r, g, b) - Math.min(r, g, b) > 8) { starts.push(index); lengths.push(1); levels.push(-1); index++; continue; }
      const level = luminance(bytes, offset);
      let end = index + 1;
      while (end < length) {
        const next = pixelAt(line, end) * 4, nr = bytes[next]!, ng = bytes[next + 1]!, nb = bytes[next + 2]!;
        if (bytes[next + 3]! < 200 || Math.max(nr, ng, nb) - Math.min(nr, ng, nb) > 8 || Math.abs(luminance(bytes, next) - level) > 4) break;
        end++;
      }
      starts.push(index); lengths.push(end - index); levels.push(level); index = end;
    }
    for (let run = 0; run < starts.length; run++) {
      const runLength = lengths[run]!, level = levels[run]!;
      if (level < 0 || runLength < CHECKER_MIN_RUN || runLength > CHECKER_MAX_RUN) continue;
      const alternates = (other: number): boolean => {
        if (other < 0 || other >= starts.length || levels[other]! < 0) return false;
        return paintedPair(level, levels[other]!) && Math.abs(lengths[other]! - runLength) <= Math.max(1, 0.2 * runLength);
      };
      // One alternating neighbour is enough: cells cut short at the pattern's edge still count, and the column test, the
      // painted greys and the square cells keep stripes and real patterns out.
      if (alternates(run - 1) || alternates(run + 1)) for (let offset = 0; offset < runLength; offset++) runs[pixelAt(line, starts[run]! + offset)] = runLength;
    }
  }
  return runs;
}

/** Pixels in a painted checkerboard: alternating along rows and along columns, with square cells. */
export function generalImageCheckerMask(bytes: Uint8Array, width: number, height: number): Uint8Array {
  const rows = checkerRuns(bytes, width, height, true), columns = checkerRuns(bytes, width, height, false), marks = new Uint8Array(width * height);
  for (let pixel = 0; pixel < marks.length; pixel++) {
    const across = rows[pixel]!, down = columns[pixel]!;
    if (across > 0 && down > 0 && Math.abs(across - down) <= Math.max(1, 0.25 * Math.max(across, down))) marks[pixel] = 1;
  }
  return marks;
}

/** True when a row or column of the result is padding: one flat colour or transparent, and unlike the source. */
function padLine(result: Uint8Array, source: Uint8Array, offsets: (index: number) => number, count: number): boolean {
  let r = 0, g = 0, b = 0, transparent = 0, difference = 0;
  for (let index = 0; index < count; index++) {
    const offset = offsets(index) * 4;
    r += result[offset]!; g += result[offset + 1]!; b += result[offset + 2]!;
    if (result[offset + 3]! < 16) transparent++;
    difference += Math.max(Math.abs(result[offset]! - source[offset]!), Math.abs(result[offset + 1]! - source[offset + 1]!), Math.abs(result[offset + 2]! - source[offset + 2]!), Math.abs(result[offset + 3]! - source[offset + 3]!));
  }
  if (difference / count < 8) return false;
  if (transparent >= BAND_LINE_SHARE * count) return true;
  r /= count; g /= count; b /= count;
  let flat = 0;
  for (let index = 0; index < count; index++) {
    const offset = offsets(index) * 4;
    if (Math.abs(result[offset]! - r) <= BAND_TOLERANCE && Math.abs(result[offset + 1]! - g) <= BAND_TOLERANCE && Math.abs(result[offset + 2]! - b) <= BAND_TOLERANCE) flat++;
  }
  return flat >= BAND_LINE_SHARE * count;
}

/** Thickness of the padding band on each side, zero where it is thinner than ordinary edge content or wider than a band. */
export function measureGeneralImageFrameBands(result: Uint8Array, source: Uint8Array, width: number, height: number): Bands {
  const row = (y: number) => padLine(result, source, x => y * width + x, width);
  const column = (x: number) => padLine(result, source, y => y * width + x, height);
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
  for (let y = 0; y < rectHeight; y++) {
    const cellY = Math.min(ALIGNMENT_GRID - 1, Math.floor(y * ALIGNMENT_GRID / rectHeight));
    for (let x = 0; x < rectWidth; x++) {
      const cell = cellY * ALIGNMENT_GRID + Math.min(ALIGNMENT_GRID - 1, Math.floor(x * ALIGNMENT_GRID / rectWidth));
      grid[cell]! += luminance(bytes, ((top + y) * width + left + x) * 4); counts[cell]!++;
    }
  }
  for (let cell = 0; cell < grid.length; cell++) grid[cell] = counts[cell]! > 0 ? grid[cell]! / counts[cell]! : 0;
  return grid;
}
const gridDistance = (a: Float64Array, b: Float64Array): number => { let sum = 0; for (let index = 0; index < a.length; index++) sum += Math.abs(a[index]! - b[index]!); return sum / a.length; };

const luminanceStdDev = (bytes: Uint8Array): number => {
  let sum = 0, squares = 0, count = 0;
  for (let offset = 0; offset < bytes.length; offset += 4) { const value = luminance(bytes, offset); sum += value; squares += value * value; count++; }
  const mean = sum / count;
  return Math.sqrt(Math.max(0, squares / count - mean * mean));
};

interface SourceAnalysis { readonly width: number; readonly height: number; readonly sampled: Sampled; readonly grid: Float64Array; readonly deviation: number; checker: Uint8Array | null }
/** Keyed by the source's encoded pixels themselves, so a lookup never copies them; size is checked on the entry. */
const sourceCache = new Map<string, SourceAnalysis>();
/** One task checks every result against the same source; the cache keeps its sampled copy, and its checker mask once needed. */
function analyseSource(source: Pixels, factor: number): SourceAnalysis | null {
  const cached = sourceCache.get(source.rgbaBase64);
  if (cached && cached.width === source.width && cached.height === source.height) { sourceCache.delete(source.rgbaBase64); sourceCache.set(source.rgbaBase64, cached); return cached; }
  const bytes = decodeGeneralImagePixels(source);
  if (!bytes) return null;
  const sampled = sample(bytes, source.width, source.height, factor);
  const analysis: SourceAnalysis = { width: source.width, height: source.height, sampled, grid: luminanceGrid(sampled.bytes, sampled.width, 0, 0, sampled.width, sampled.height), deviation: luminanceStdDev(sampled.bytes), checker: null };
  sourceCache.set(source.rgbaBase64, analysis);
  while (sourceCache.size > SOURCE_CACHE_ENTRIES) sourceCache.delete(sourceCache.keys().next().value!);
  return analysis;
}
const sourceChecker = (source: SourceAnalysis): Uint8Array => source.checker ??= generalImageCheckerMask(source.sampled.bytes, source.sampled.width, source.sampled.height);

interface OutsideMeasurement { readonly changedFraction: number; readonly cast: readonly [number, number, number]; readonly detailRatio: number | null }

/** Change, mean signed colour shift and gradient energy ratio of `result` against `source` outside the allowed region. */
function measureOutside(result: Uint8Array, source: Uint8Array, support: Uint8Array, width: number, height: number): OutsideMeasurement | null {
  let outside = 0, changed = 0, red = 0, green = 0, blue = 0, resultEnergy = 0, sourceEnergy = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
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

/** Changed pixels, the changed ones that are opaque neutral grey (the only ones a painted checker can be), and lost alpha. */
function countChanged(result: Uint8Array, source: Uint8Array): Readonly<{ changed: Uint8Array; count: number; neutral: number; alphaLost: number }> {
  const changed = new Uint8Array(result.length / 4);
  let count = 0, neutral = 0, alphaLost = 0;
  for (let pixel = 0, offset = 0; offset < result.length; pixel++, offset += 4) {
    const r = result[offset]!, g = result[offset + 1]!, b = result[offset + 2]!, a = result[offset + 3]!;
    if (Math.max(Math.abs(r - source[offset]!), Math.abs(g - source[offset + 1]!), Math.abs(b - source[offset + 2]!), Math.abs(a - source[offset + 3]!)) <= CHANGED_DELTA) continue;
    changed[pixel] = 1; count++;
    if (a >= 200 && Math.max(r, g, b) - Math.min(r, g, b) <= 8) neutral++;
    if (source[offset + 3]! >= 250 && a <= 16) alphaLost++;
  }
  return { changed, count, neutral, alphaLost };
}

/** Full-resolution band thickness near a sampled estimate; the estimate scaled up when the full-size edge reads differently. */
function refineBands(estimate: Bands, factor: number, raw: Uint8Array, source: Uint8Array, width: number, height: number): Bands {
  if (factor === 1) return estimate;
  const full = measureGeneralImageFrameBands(raw, source, width, height);
  const pick = (sampled: number, measured: number, limit: number) => sampled === 0 ? 0 : Math.abs(measured - sampled * factor) <= 2 * factor ? measured : Math.min(limit, sampled * factor);
  return { top: pick(estimate.top, full.top, height), bottom: pick(estimate.bottom, full.bottom, height), left: pick(estimate.left, full.left, width), right: pick(estimate.right, full.right, width) };
}

/**
 * Checks one result and returns the (possibly repaired) pixels with the report; null when the result, source or mask cannot
 * be read at the same size, in which case the caller keeps its own path unchanged.
 */
export function runGeneralImageLocalCritic(input: GeneralImageLocalCriticInput): GeneralImageLocalCriticOutcome | null {
  const { width, height } = input.source;
  if (input.result.width !== width || input.result.height !== height || input.mask && (input.mask.width !== width || input.mask.height !== height)) return null;
  const factor = factorFor(width, height), frameIntent = input.frameIntent ?? 'unknown';
  const raw = decodeGeneralImagePixels(input.result), supportFull = input.mask ? decodeGeneralImagePixels(input.mask) : null;
  const source = analyseSource(input.source, factor);
  if (!raw || !source || input.mask && !supportFull) return null;
  const sw = source.sampled.width, sh = source.sampled.height, sampledTotal = sw * sh;
  const support = supportFull ? sample(supportFull, width, height, factor).bytes : null;
  const defects = new Set<GeneralImageLocalCriticDefect>(), repairs: GeneralImageLocalCriticRepair[] = [], notes: string[] = [];
  const measurements: Record<string, number> = { analysisScale: factor };

  // Padding: flat or transparent edge bands whose inner rectangle, stretched to the whole frame, lines up with the photo far
  // better than it does where it stands — the model drew the whole photo smaller. Alignment decides, not aspect, because a
  // photo letterboxed inside a square output and stretched back is scaled unevenly yet still lines up. Content that already
  // lines up in place (a subject kept where it was on a new backdrop) is not padding.
  const rawSampled = sample(raw, width, height, factor);
  const bands = measureGeneralImageFrameBands(rawSampled.bytes, source.sampled.bytes, sw, sh);
  let padded = false;
  if (bands.top + bands.right + bands.bottom + bands.left > 0) {
    const rectWidth = sw - bands.left - bands.right, rectHeight = sh - bands.top - bands.bottom;
    if (rectWidth >= 2 && rectHeight >= 2) {
      const content = luminanceGrid(rawSampled.bytes, sw, bands.left, bands.top, rectWidth, rectHeight);
      const inPlace = gridDistance(content, luminanceGrid(source.sampled.bytes, sw, bands.left, bands.top, rectWidth, rectHeight)), scaledBack = gridDistance(content, source.grid);
      padded = scaledBack <= FRAME_ALIGNMENT_GAIN * inPlace && inPlace - scaledBack >= FRAME_ALIGNMENT_MIN_DROP;
      Object.assign(measurements, { frameTop: bands.top * factor, frameRight: bands.right * factor, frameBottom: bands.bottom * factor, frameLeft: bands.left * factor, frameAlignmentInPlace: round(inPlace, 2), frameAlignmentAfter: round(scaledBack, 2) });
    }
  }
  let working = raw, cropped = false;
  if (padded) {
    defects.add('frame');
    const sides = `${measurements.frameTop} px top, ${measurements.frameRight} right, ${measurements.frameBottom} bottom, ${measurements.frameLeft} left`;
    if (frameIntent === 'not-intended') {
      const sourceFull = decodeGeneralImagePixels(input.source);
      if (!sourceFull) return null;
      const full = refineBands(bands, factor, raw, sourceFull, width, height);
      Object.assign(measurements, { frameTop: full.top, frameRight: full.right, frameBottom: full.bottom, frameLeft: full.left });
      working = resampleRect(raw, width, height, full.left, full.top, width - full.left - full.right, height - full.top - full.bottom);
      cropped = true; repairs.push('frame-cropped');
      notes.push(`The result was padded (${full.top} px top, ${full.right} right, ${full.bottom} bottom, ${full.left} left); the padding was cropped and the photo scaled back into place.`);
    } else notes.push(`The result looks padded (${sides}); the request may have asked for a frame, so it was left unchanged.`);
  }

  const workingSampled = cropped ? sample(working, width, height, factor).bytes : rawSampled.bytes;
  const outside = support ? measureOutside(workingSampled, source.sampled.bytes, support, sw, sh) : null;
  let pixels = cropped ? encodeGeneralImagePixels(width, height, working) : { width, height, rgbaBase64: input.result.rgbaBase64 };
  if (!pixels) return null;
  let finalSampled = workingSampled;
  if (input.restore) {
    const restored = input.restore(pixels);
    const restoredBytes = restored ? decodeGeneralImagePixels(restored) : null;
    if (!restored || !restoredBytes || restoredBytes.length !== raw.length) return null;
    pixels = restored; finalSampled = sample(restoredBytes, width, height, factor).bytes;
  }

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

  const counts = countChanged(finalSampled, source.sampled.bytes);
  // The two-axis checker scan runs only when enough changed pixels are neutral grey to reach the reporting threshold.
  let checkered = 0;
  if (counts.neutral >= CHECKER_REPORTED_FRACTION * sampledTotal) {
    const finalChecker = generalImageCheckerMask(finalSampled, sw, sh), before = sourceChecker(source);
    for (let pixel = 0; pixel < sampledTotal; pixel++) if (counts.changed[pixel] && finalChecker[pixel] && !before[pixel]) checkered++;
  }
  const checkerFraction = checkered / sampledTotal, checkerChangedShare = counts.count > 0 ? checkered / counts.count : 0, alphaLostFraction = counts.alphaLost / sampledTotal;
  const deviation = luminanceStdDev(finalSampled);
  Object.assign(measurements, { changedFraction: round(counts.count / sampledTotal), checkerFraction: round(checkerFraction), checkerChangedShare: round(checkerChangedShare), alphaLostFraction: round(alphaLostFraction), luminanceStdDev: round(deviation, 2) });
  const painted = checkerFraction >= CHECKER_BROKEN_FRACTION && checkerChangedShare >= CHECKER_BROKEN_CHANGED_SHARE;
  if (checkerFraction >= CHECKER_REPORTED_FRACTION) { defects.add('checkerboard'); notes.push(`${percent(checkerFraction)} of the result is a two-tone grey checkerboard${painted ? ', painted where the photo was' : ''}.`); }
  if (alphaLostFraction >= ALPHA_LOST_FRACTION) { defects.add('transparent'); notes.push(`${percent(alphaLostFraction)} of the photo's opaque pixels became transparent.`); }
  const blank = deviation < BLANK_STDDEV && source.deviation >= BLANK_SOURCE_STDDEV;
  if (blank && input.flatFillIntent !== 'intended') { defects.add('blank'); notes.push('The result is a single flat colour.'); }

  const broken = painted || (blank && input.flatFillIntent === 'not-intended');
  const open = [...defects].filter(defect => !(defect === 'frame' && cropped) && !(defect === 'outside-change' && input.restore));
  const verdict: GeneralImageLocalCriticReport['verdict'] = broken ? 'broken' : open.length === 0 ? 'clean' : 'uncertain';
  const summary = (notes.length === 0 ? 'The local check found no frame, checkerboard, transparency or outside-region defect.' : notes.join(' ')).slice(0, GENERAL_IMAGE_LOCAL_CRITIC_SUMMARY_CHARACTERS);
  return { pixels, report: Object.freeze({ verdict, defects: Object.freeze([...defects]), repairs: Object.freeze(repairs), measurements: Object.freeze(measurements), summary }) };
}
