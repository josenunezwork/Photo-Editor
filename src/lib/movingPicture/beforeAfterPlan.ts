import { stripExportExtension } from '@/lib/export/exportFormats';

import type { RgbaFrame } from './frameRenderer';
import {
  MP4_FPS,
  mp4TargetBitrate,
  type GifFrameSlot,
  type MovingPictureDimensions,
} from './movingPicturePlan';

export type BeforeAfterKind = 'film' | 'sliding-line' | 'still';
export type BeforeAfterShape = 'square' | 'tall' | 'wide';
export type BeforeAfterStillLayout = 'split' | 'side-by-side';
export type BeforeAfterMotionFormat = 'mp4' | 'gif';
export type BeforeAfterStillFormat = 'png' | 'jpeg';
export type BeforeAfterFormat = BeforeAfterMotionFormat | BeforeAfterStillFormat;

export interface BeforeAfterLabels {
  readonly enabled: boolean;
  readonly beforeText: string;
  readonly afterText: string;
  /** Plain app name when switched on; `null` when off (default). */
  readonly appMarkText: string | null;
}

export const BEFORE_AFTER_MIN_DURATION_SEC = 5;
export const BEFORE_AFTER_MAX_DURATION_SEC = 10;
export const BEFORE_AFTER_DEFAULT_FILM_DURATION_SEC = 8;
export const BEFORE_AFTER_DEFAULT_LINE_DURATION_SEC = 6;
export const BEFORE_AFTER_DURATION_STEP_SEC = 0.5;
export const BEFORE_AFTER_MAX_STEPS = 8;
export const BEFORE_AFTER_TRANSITION_SEC = 0.2;
export const BEFORE_AFTER_FINAL_HOLD_SEC = 2.0;
/** Perceptual visual difference below which consecutive steps are joined into one. */
export const BEFORE_AFTER_SIMILAR_STEP_THRESHOLD = 0.014;
export const BEFORE_AFTER_DEFAULT_SPLIT = 0.5;

const SHAPE_ASPECT: Readonly<Record<BeforeAfterShape, number>> = {
  square: 1,
  tall: 9 / 16,
  wide: 16 / 9,
};

const FORMAT_LONG_EDGE_CAP: Readonly<Record<BeforeAfterFormat, Readonly<Record<BeforeAfterShape, number>>>> = {
  mp4: { square: 1080, tall: 1920, wide: 1920 },
  gif: { square: 720, tall: 800, wide: 800 },
  png: { square: 2048, tall: 2560, wide: 2560 },
  jpeg: { square: 2048, tall: 2560, wide: 2560 },
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function smootherstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function alignDimension(value: number, even: boolean): number {
  const rounded = Math.max(2, Math.round(value));
  if (!even) return rounded;
  return Math.max(2, Math.floor(rounded / 2) * 2);
}

export function defaultBeforeAfterShape(sourceWidth: number, sourceHeight: number): BeforeAfterShape {
  const ratio = sourceWidth / Math.max(1, sourceHeight);
  if (ratio > 1.22) return 'wide';
  if (ratio < 0.82) return 'tall';
  return 'square';
}

export function clampBeforeAfterDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) return BEFORE_AFTER_DEFAULT_FILM_DURATION_SEC;
  const snapped = Math.round(seconds / BEFORE_AFTER_DURATION_STEP_SEC) * BEFORE_AFTER_DURATION_STEP_SEC;
  return clamp(snapped, BEFORE_AFTER_MIN_DURATION_SEC, BEFORE_AFTER_MAX_DURATION_SEC);
}

/**
 * Computes output pixel dimensions for Square (1:1), Tall (9:16), or Wide (16:9).
 * Never upscales far past the available source pixels; keeps even dimensions for H.264 MP4.
 */
export function computeBeforeAfterDimensions(
  sourceWidth: number,
  sourceHeight: number,
  shape: BeforeAfterShape,
  format: BeforeAfterFormat,
): MovingPictureDimensions {
  const srcW = Math.max(2, Math.round(sourceWidth));
  const srcH = Math.max(2, Math.round(sourceHeight));
  const aspect = SHAPE_ASPECT[shape];
  const even = format === 'mp4';
  const maxLong = FORMAT_LONG_EDGE_CAP[format][shape];

  const srcAspect = srcW / srcH;
  const availW = srcAspect > aspect ? srcH * aspect : srcW;
  const availH = srcAspect > aspect ? srcH : srcW / aspect;
  const availLong = Math.max(availW, availH);
  // Allow modest scale-up only on very small test/icon images so labels and the fine line stay legible.
  const floorLong = format === 'gif' ? 320 : 480;
  const targetLong = Math.min(maxLong, Math.max(availLong, Math.min(floorLong, maxLong)));
  const scale = targetLong / Math.max(1, availLong);

  const width = alignDimension(availW * scale, even);
  const height = alignDimension(availH * scale, even);
  return { width, height };
}

export function computeBeforeAfterSourceLongEdge(
  sourceWidth: number,
  sourceHeight: number,
  output: MovingPictureDimensions,
): number {
  const srcW = Math.max(2, Math.round(sourceWidth));
  const srcH = Math.max(2, Math.round(sourceHeight));
  const outAspect = output.width / Math.max(1, output.height);
  const srcAspect = srcW / srcH;
  const baseCropW = srcAspect > outAspect ? srcH * outAspect : srcW;
  const scaleNeeded = output.width / Math.max(1, baseCropW);
  const longEdge = Math.max(srcW, srcH);
  return Math.min(longEdge, Math.max(Math.max(output.width, output.height), Math.ceil(longEdge * scaleNeeded)), 3072);
}

/**
 * Measures visual difference between two RGBA frames in `[0, 1]`, combining whole-frame
 * RMS change with the strongest 8×8 local tile so both global color grades and localized
 * edits (text, retouching, badge, cutout cleanup) register honestly.
 */
export function measureFrameDifference(a: RgbaFrame, b: RgbaFrame): number {
  const sampleCols = Math.min(96, Math.max(1, a.width, b.width));
  const sampleRows = Math.min(96, Math.max(1, a.height, b.height));
  const tileGrid = 8;
  const tileSums = new Float64Array(tileGrid * tileGrid);
  const tileCounts = new Uint32Array(tileGrid * tileGrid);

  let totalSq = 0;
  let totalCount = 0;
  const inv255 = 1 / 255;

  for (let sy = 0; sy < sampleRows; sy += 1) {
    const v = (sy + 0.5) / sampleRows;
    const ay = Math.min(a.height - 1, Math.floor(v * a.height));
    const by = Math.min(b.height - 1, Math.floor(v * b.height));
    const ty = Math.min(tileGrid - 1, Math.floor(v * tileGrid));
    const aRow = ay * a.width;
    const bRow = by * b.width;

    for (let sx = 0; sx < sampleCols; sx += 1) {
      const u = (sx + 0.5) / sampleCols;
      const ax = Math.min(a.width - 1, Math.floor(u * a.width));
      const bx = Math.min(b.width - 1, Math.floor(u * b.width));
      const tx = Math.min(tileGrid - 1, Math.floor(u * tileGrid));

      const ap = (aRow + ax) * 4;
      const bp = (bRow + bx) * 4;

      // Composite transparent pixels over white so cutout alpha changes count visibly.
      const aa = a.data[ap + 3]! * inv255;
      const ba = b.data[bp + 3]! * inv255;
      const ar = (a.data[ap]! * inv255) * aa + (1 - aa);
      const ag = (a.data[ap + 1]! * inv255) * aa + (1 - aa);
      const ab = (a.data[ap + 2]! * inv255) * aa + (1 - aa);
      const br = (b.data[bp]! * inv255) * ba + (1 - ba);
      const bg = (b.data[bp + 1]! * inv255) * ba + (1 - ba);
      const bb = (b.data[bp + 2]! * inv255) * ba + (1 - ba);

      const dr = ar - br;
      const dg = ag - bg;
      const db = ab - bb;
      const sq = (dr * dr + dg * dg + db * db) / 3;

      totalSq += sq;
      totalCount += 1;
      const tileIdx = ty * tileGrid + tx;
      tileSums[tileIdx] = tileSums[tileIdx]! + sq;
      tileCounts[tileIdx] = tileCounts[tileIdx]! + 1;
    }
  }

  const globalRms = totalCount > 0 ? Math.sqrt(totalSq / totalCount) : 0;
  let maxTileRms = 0;
  for (let i = 0; i < tileSums.length; i += 1) {
    const count = tileCounts[i]!;
    if (count > 0) {
      const rms = Math.sqrt(tileSums[i]! / count);
      if (rms > maxTileRms) maxTileRms = rms;
    }
  }
  return clamp(0.65 * globalRms + 0.35 * maxTileRms, 0, 1);
}

export interface SelectedFilmSteps<T extends RgbaFrame = RgbaFrame> {
  /** Ordered frames from Before (`[0]`) through each kept step to After (`[length - 1]`). */
  readonly frames: readonly T[];
  /** Visual change magnitude for each transition `frames[i] -> frames[i + 1]`. */
  readonly deltas: readonly number[];
  readonly originalCount: number;
  readonly joinedCount: number;
}

/**
 * Joins steps that look alike and caps the sequence at `maxSteps` transitions (at most
 * `maxSteps + 1` frames), always preserving the opening Before frame and final After frame.
 */
export function selectFilmSteps<T extends RgbaFrame>(
  candidates: readonly T[],
  maxSteps = BEFORE_AFTER_MAX_STEPS,
  similarThreshold = BEFORE_AFTER_SIMILAR_STEP_THRESHOLD,
): SelectedFilmSteps<T> {
  if (candidates.length === 0) {
    return { frames: [], deltas: [], originalCount: 0, joinedCount: 0 };
  }
  if (candidates.length === 1) {
    return { frames: [candidates[0]!], deltas: [], originalCount: 1, joinedCount: 0 };
  }

  const first = candidates[0]!;
  const last = candidates[candidates.length - 1]!;
  const kept: T[] = [first];

  // Pass 1: drop intermediate frames that look essentially identical to the previously kept state.
  for (let i = 1; i < candidates.length - 1; i += 1) {
    const candidate = candidates[i]!;
    const prev = kept[kept.length - 1]!;
    if (measureFrameDifference(prev, candidate) >= similarThreshold) {
      kept.push(candidate);
    }
  }

  // Drop trailing intermediate frames that already look identical to the final picture.
  while (kept.length > 1 && measureFrameDifference(kept[kept.length - 1]!, last) < similarThreshold) {
    kept.pop();
  }
  kept.push(last);

  // Pass 2: if still above maxSteps transitions, repeatedly join the two most similar consecutive steps.
  const maxFrames = Math.max(2, Math.floor(maxSteps) + 1);
  while (kept.length > maxFrames) {
    let dropIndex = 1;
    let smallestJump = Number.POSITIVE_INFINITY;
    for (let i = 1; i < kept.length - 1; i += 1) {
      const leftDiff = measureFrameDifference(kept[i - 1]!, kept[i]!);
      const rightDiff = measureFrameDifference(kept[i]!, kept[i + 1]!);
      const score = Math.min(leftDiff, rightDiff);
      if (score < smallestJump) {
        smallestJump = score;
        dropIndex = i;
      }
    }
    kept.splice(dropIndex, 1);
  }

  const deltas: number[] = [];
  for (let i = 0; i < kept.length - 1; i += 1) {
    deltas.push(measureFrameDifference(kept[i]!, kept[i + 1]!));
  }

  return {
    frames: kept,
    deltas,
    originalCount: candidates.length,
    joinedCount: Math.max(0, candidates.length - kept.length),
  };
}

export type FilmSegment =
  | { readonly kind: 'step'; readonly index: number; readonly startSec: number; readonly endSec: number }
  | { readonly kind: 'fade'; readonly fromIndex: number; readonly toIndex: number; readonly startSec: number; readonly endSec: number }
  | { readonly kind: 'to-side-by-side'; readonly fromIndex: number; readonly startSec: number; readonly endSec: number }
  | { readonly kind: 'side-by-side'; readonly startSec: number; readonly endSec: number }
  | { readonly kind: 'from-side-by-side'; readonly toIndex: number; readonly startSec: number; readonly endSec: number }
  | { readonly kind: 'final'; readonly index: number; readonly startSec: number; readonly endSec: number };

export interface FilmTimeline {
  readonly durationSec: number;
  readonly frameCount: number;
  readonly transitionSec: number;
  readonly finalHoldSec: number;
  readonly segments: readonly FilmSegment[];
}

export type FilmFrameState = {
  readonly beforeLabelOpacity: number;
  readonly afterLabelOpacity: number;
  /** The words on the two photos of the side-by-side frame. */
  readonly pairLabelOpacity: number;
} & (
  | { readonly kind: 'step' | 'final'; readonly index: number }
  | { readonly kind: 'fade'; readonly fromIndex: number; readonly toIndex: number; readonly blend: number }
  | { readonly kind: 'to-side-by-side'; readonly fromIndex: number; readonly blend: number }
  | { readonly kind: 'side-by-side' }
  | { readonly kind: 'from-side-by-side'; readonly toIndex: number; readonly blend: number }
);

/**
 * Builds the calm Film timeline (5–10 s):
 * 1. Opening hold on the photo as opened (Before)
 * 2. Step-by-step growth with soft 200 ms crossfades, pacing small changes faster and large changes slower
 * 3. Soft 200 ms change into Before & After side by side
 * 4. Soft 200 ms change into the finished picture, held for 2.0 seconds
 */
export function buildFilmTimeline(durationSec: number, stepDeltas: readonly number[]): FilmTimeline {
  const totalSec = clampBeforeAfterDuration(durationSec);
  const stepCount = Math.max(1, Math.min(BEFORE_AFTER_MAX_STEPS, stepDeltas.length));
  const lastIndex = stepCount;

  const finalHoldSec = BEFORE_AFTER_FINAL_HOLD_SEC;
  const sideBySideHoldSec = clamp(totalSec * 0.16, 0.9, 1.35);
  const openHoldSec = clamp(totalSec * 0.11, 0.55, 0.95);
  const beatFadeSec = BEFORE_AFTER_TRANSITION_SEC;
  const growthBudget = Math.max(0.4, totalSec - openHoldSec - sideBySideHoldSec - finalHoldSec - 2 * beatFadeSec);

  // Keep every transition at 200 ms unless 8 steps are tightly packed into the shortest 5 s film.
  const stepFadeSec = Math.min(BEFORE_AFTER_TRANSITION_SEC, (growthBudget * 0.5) / stepCount);
  const holdBudget = Math.max(0, growthBudget - stepCount * stepFadeSec);

  const usedDeltas = stepDeltas.slice(0, stepCount);
  while (usedDeltas.length < stepCount) usedDeltas.push(0.15);
  const maxDelta = Math.max(0.015, ...usedDeltas);
  // Small edits hold briefly (~0.4x); large transformations linger (~1.6x).
  const weights = usedDeltas.map((delta) => 0.4 + 1.2 * clamp(delta / maxDelta, 0, 1));
  const weightSum = weights.reduce((acc, w) => acc + w, 0) || 1;

  const segments: FilmSegment[] = [];
  let t = 0;
  const push = (seg: FilmSegment) => {
    segments.push(seg);
    t = seg.endSec;
  };

  push({ kind: 'step', index: 0, startSec: t, endSec: t + openHoldSec });

  for (let i = 0; i < stepCount; i += 1) {
    push({ kind: 'fade', fromIndex: i, toIndex: i + 1, startSec: t, endSec: t + stepFadeSec });
    const hold = (holdBudget * weights[i]!) / weightSum;
    if (hold > 0.005) {
      push({ kind: 'step', index: i + 1, startSec: t, endSec: t + hold });
    }
  }

  push({ kind: 'to-side-by-side', fromIndex: lastIndex, startSec: t, endSec: t + beatFadeSec });
  push({ kind: 'side-by-side', startSec: t, endSec: t + sideBySideHoldSec });
  push({ kind: 'from-side-by-side', toIndex: lastIndex, startSec: t, endSec: t + beatFadeSec });
  push({ kind: 'final', index: lastIndex, startSec: t, endSec: totalSec });

  return {
    durationSec: totalSec,
    frameCount: stepCount + 1,
    transitionSec: stepFadeSec,
    finalHoldSec,
    segments,
  };
}

export function evaluateFilmTimeline(timeline: FilmTimeline, timeSec: number): FilmFrameState {
  const t = clamp(Number.isFinite(timeSec) ? timeSec : 0, 0, timeline.durationSec);
  const seg = timeline.segments.find((entry) => t <= entry.endSec) ?? timeline.segments[timeline.segments.length - 1]!;
  const span = Math.max(1e-6, seg.endSec - seg.startSec);
  const local = clamp((t - seg.startSec) / span, 0, 1);

  const blend = smootherstep(local);
  const quiet = { beforeLabelOpacity: 0, afterLabelOpacity: 0, pairLabelOpacity: 0 };

  switch (seg.kind) {
    case 'step':
      return { ...quiet, kind: 'step', index: seg.index, beforeLabelOpacity: seg.index === 0 ? 1 : 0 };
    case 'fade':
      return {
        ...quiet, kind: 'fade', fromIndex: seg.fromIndex, toIndex: seg.toIndex, blend,
        beforeLabelOpacity: seg.fromIndex === 0 ? 1 - blend : 0,
      };
    case 'to-side-by-side':
      return { ...quiet, kind: 'to-side-by-side', fromIndex: seg.fromIndex, blend, pairLabelOpacity: blend };
    case 'side-by-side':
      return { ...quiet, kind: 'side-by-side', pairLabelOpacity: 1 };
    case 'from-side-by-side':
      return {
        ...quiet, kind: 'from-side-by-side', toIndex: seg.toIndex, blend,
        afterLabelOpacity: blend, pairLabelOpacity: 1 - blend,
      };
    case 'final':
      return { ...quiet, kind: 'final', index: seg.index, afterLabelOpacity: 1 };
  }
}

/**
 * Evaluates the sliding divider position `split ∈ [0, 1]` for a single smooth sweep
 * across and back (Left = Before, Right = After):
 * holds briefly on Before (`1`), sweeps smoothly across to After (`0`), pauses calmly,
 * sweeps back to Before (`1`), and settles.
 */
export function evaluateSlidingLine(phase: number): number {
  const u = ((phase % 1) + 1) % 1;
  const edgeHold = 0.08;
  const sweep = 0.36;
  const midHoldEnd = 1 - edgeHold - sweep;
  if (u <= edgeHold) return 1;
  if (u < edgeHold + sweep) return 1 - smootherstep((u - edgeHold) / sweep);
  if (u <= midHoldEnd) return 0;
  if (u < 1 - edgeHold) return smootherstep((u - midHoldEnd) / sweep);
  return 1;
}

/** Frames of the MP4. A GIF goes by `beforeAfterGifSchedule`. */
export function beforeAfterFrameCount(durationSec: number): number {
  return Math.max(2, Math.round(clampBeforeAfterDuration(durationSec) * MP4_FPS));
}

const GIF_MOVING_FRAME_CS = 5;

/**
 * A GIF frame for each stretch in which nothing moves, however long, and one every 50 ms while
 * something does. The delays add up to the exact length.
 */
export function beforeAfterGifSchedule(
  kind: BeforeAfterKind,
  durationSec: number,
  stepDeltas: readonly number[],
): readonly GifFrameSlot[] {
  const seconds = clampBeforeAfterDuration(durationSec);
  const totalCs = Math.round(seconds * 100);
  const timeline = buildFilmTimeline(seconds, stepDeltas.length > 0 ? stepDeltas : [1]);
  const lookAt = (cs: number): string => (kind === 'film'
    ? JSON.stringify(evaluateFilmTimeline(timeline, cs / 100))
    : evaluateSlidingLine(cs / totalCs).toFixed(4));

  const slots: GifFrameSlot[] = [];
  let start = 0;
  while (start < totalCs) {
    const look = lookAt(start);
    let end = start + 1;
    while (end < totalCs && lookAt(end) === look) end += 1;
    const still = end - start >= GIF_MOVING_FRAME_CS;
    if (!still) {
      // Four of these make a 200 ms change; it ends where the picture comes to rest.
      end = start + 1;
      while (end < totalCs && end - start < GIF_MOVING_FRAME_CS && lookAt(end) !== lookAt(end + 1)) end += 1;
    }
    // Browsers play a delay below 2 as 10, so a last crumb goes to the frame before it.
    const last = slots[slots.length - 1];
    if (end - start < 2 && last) slots[slots.length - 1] = { phase: last.phase, delayCs: last.delayCs + end - start };
    else slots.push({ phase: (still ? start : (start + end) / 2) / totalCs, delayCs: end - start });
    start = end;
  }
  return slots;
}

export function estimateBeforeAfterBytes(
  output: MovingPictureDimensions,
  kind: BeforeAfterKind,
  durationSec: number,
  format: BeforeAfterFormat,
  stepDeltas: readonly number[] = [],
): number {
  const pixels = output.width * output.height;
  if (kind === 'still') {
    if (format === 'png') return Math.round(pixels * 1.4 + 8_192);
    return Math.round(pixels * 0.28 + 12_288);
  }
  const sec = clampBeforeAfterDuration(durationSec);
  if (format === 'mp4') {
    const bitrate = mp4TargetBitrate(output.width, output.height);
    return Math.round((bitrate * sec * 0.9) / 8 + 16_384);
  }
  const frames = beforeAfterGifSchedule(kind, sec, stepDeltas).length;
  const bytesPerPixelFrame = kind === 'film' ? 0.13 : 0.11;
  return Math.round(pixels * 0.55 + pixels * Math.max(0, frames - 1) * bytesPerPixelFrame + 2_048);
}

export function beforeAfterFileName(
  documentName: string,
  kind: BeforeAfterKind,
  format: BeforeAfterFormat,
): string {
  const base = stripExportExtension(documentName || 'photo').trim() || 'photo';
  const safe = base.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 72).trim() || 'photo';
  const suffix = kind === 'still' ? 'before-after' : kind === 'sliding-line' ? 'before-after-line' : 'before-after-film';
  const ext = format === 'jpeg' ? 'jpg' : format;
  return `${safe}-${suffix}.${ext}`;
}
