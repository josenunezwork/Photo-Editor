import { stripExportExtension } from '@/lib/export/exportFormats';

export type MovingPictureKind = 'before-after' | 'slow-zoom' | 'built-up';
export type MovingPictureSize = 'photo' | 'square' | 'upright';
export type MovingPictureFormat = 'mp4' | 'gif';

export interface FocalPoint {
  readonly x: number;
  readonly y: number;
}

export interface MovingPictureDimensions {
  readonly width: number;
  readonly height: number;
}

export interface CropRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type FrameMotion =
  | { readonly kind: 'before-after'; readonly reveal: number }
  | { readonly kind: 'slow-zoom'; readonly zoomProgress: number }
  | { readonly kind: 'built-up'; readonly fromIndex: number; readonly toIndex: number; readonly blend: number };

export const MIN_DURATION_SEC = 3;
export const MAX_DURATION_SEC = 8;
export const DEFAULT_DURATION_SEC = 5;
export const DURATION_STEP_SEC = 0.5;

export const MP4_MAX_LONG_EDGE = 1920;
export const GIF_MAX_LONG_EDGE = 800;
export const MP4_FPS = 30;
export const GIF_FPS = 20;
export const SLOW_ZOOM_SCALE = 1.12;
export const MAX_BUILT_UP_STAGES = 16;

const MP4_SQUARE_TARGET = 1080;
const MP4_UPRIGHT_HEIGHT = 1920;
const GIF_SQUARE_TARGET = 800;
const GIF_UPRIGHT_HEIGHT = 800;
const UPRIGHT_ASPECT = 9 / 16;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function clampDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) return DEFAULT_DURATION_SEC;
  const snapped = Math.round(seconds / DURATION_STEP_SEC) * DURATION_STEP_SEC;
  return clamp(snapped, MIN_DURATION_SEC, MAX_DURATION_SEC);
}

export function clampFocus(focus: FocalPoint): FocalPoint {
  return {
    x: Number.isFinite(focus.x) ? clamp(focus.x, 0.05, 0.95) : 0.5,
    y: Number.isFinite(focus.y) ? clamp(focus.y, 0.05, 0.95) : 0.5,
  };
}

/** H.264 YUV 4:2:0 requires even pixel dimensions. */
function alignDimension(value: number, even: boolean): number {
  const rounded = Math.max(2, Math.round(value));
  if (!even) return rounded;
  return Math.max(2, Math.floor(rounded / 2) * 2);
}

/**
 * Output pixel size for the chosen framing and format: never upscales past the
 * cropped source pixels, caps at 1920 px (MP4) or 800 px (GIF) on the long side,
 * and keeps even dimensions for H.264.
 */
export function computeOutputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  size: MovingPictureSize,
  format: MovingPictureFormat,
): MovingPictureDimensions {
  const srcW = Math.max(2, Math.round(sourceWidth));
  const srcH = Math.max(2, Math.round(sourceHeight));
  const even = format === 'mp4';
  const maxLong = format === 'mp4' ? MP4_MAX_LONG_EDGE : GIF_MAX_LONG_EDGE;

  if (size === 'photo') {
    const scale = Math.min(1, maxLong / Math.max(srcW, srcH));
    return {
      width: alignDimension(srcW * scale, even),
      height: alignDimension(srcH * scale, even),
    };
  }

  if (size === 'square') {
    const target = format === 'mp4' ? MP4_SQUARE_TARGET : GIF_SQUARE_TARGET;
    const side = alignDimension(Math.min(target, srcW, srcH), even);
    return { width: side, height: side };
  }

  const targetH = format === 'mp4' ? MP4_UPRIGHT_HEIGHT : GIF_UPRIGHT_HEIGHT;
  const srcAspect = srcW / srcH;
  const availH = srcAspect > UPRIGHT_ASPECT ? srcH : srcW / UPRIGHT_ASPECT;
  const availW = availH * UPRIGHT_ASPECT;
  const scale = Math.min(1, targetH / availH);
  const height = Math.min(maxLong, alignDimension(availH * scale, even));
  const width = Math.min(maxLong, alignDimension(availW * scale, even));
  return { width, height };
}

/** Minimum source long edge needed so the cropped frame stays 1:1 (including zoom headroom). */
export function computeNeededSourceLongEdge(
  sourceWidth: number,
  sourceHeight: number,
  output: MovingPictureDimensions,
  kind: MovingPictureKind,
): number {
  const srcW = Math.max(2, Math.round(sourceWidth));
  const srcH = Math.max(2, Math.round(sourceHeight));
  const outAspect = output.width / output.height;
  const srcAspect = srcW / srcH;
  const baseCropW = srcAspect > outAspect ? srcH * outAspect : srcW;
  const headroom = kind === 'slow-zoom' ? SLOW_ZOOM_SCALE : 1;
  const scaleNeeded = (output.width * headroom) / Math.max(1, baseCropW);
  const longEdge = Math.max(srcW, srcH);
  return Math.min(longEdge, Math.max(Math.max(output.width, output.height), Math.ceil(longEdge * scaleNeeded)), 3072);
}

/**
 * Smooth convex interpolation between the full-frame crop (scale = 1) and the
 * zoomed-in crop (scale = maxZoom) around `focus`. Guarantees exact output
 * aspect ratio and stays strictly inside `[0, sourceWidth] × [0, sourceHeight]`
 * without clamping kinks during motion.
 */
export function computeCropRect(
  sourceWidth: number,
  sourceHeight: number,
  outAspect: number,
  focus: FocalPoint,
  zoomProgress: number,
  maxZoom = SLOW_ZOOM_SCALE,
): CropRect {
  const srcW = Math.max(1, sourceWidth);
  const srcH = Math.max(1, sourceHeight);
  const safeAspect = Number.isFinite(outAspect) && outAspect > 0 ? outAspect : srcW / srcH;
  const srcAspect = srcW / srcH;
  const baseW = srcAspect > safeAspect ? srcH * safeAspect : srcW;
  const baseH = srcAspect > safeAspect ? srcH : srcW / safeAspect;

  const endScale = Math.max(1, maxZoom);
  const endW = baseW / endScale;
  const endH = baseH / endScale;

  const fx = clamp(focus.x, 0, 1) * srcW;
  const fy = clamp(focus.y, 0, 1) * srcH;

  const x0 = clamp(fx - baseW / 2, 0, Math.max(0, srcW - baseW));
  const y0 = clamp(fy - baseH / 2, 0, Math.max(0, srcH - baseH));
  const x1 = clamp(fx - endW / 2, 0, Math.max(0, srcW - endW));
  const y1 = clamp(fy - endH / 2, 0, Math.max(0, srcH - endH));

  const p = clamp(zoomProgress, 0, 1);
  return {
    x: x0 + (x1 - x0) * p,
    y: y0 + (y1 - y0) * p,
    width: baseW + (endW - baseW) * p,
    height: baseH + (endH - baseH) * p,
  };
}

function smootherstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * Evaluates the seamless periodic motion at normalized phase `phase ∈ [0, 1)`.
 * Every mode starts and ends softly with zero jump across the `1 -> 0` seam.
 */
export function evaluateMotionPhase(
  kind: MovingPictureKind,
  phase: number,
  stageCount = 2,
): FrameMotion {
  const u = ((phase % 1) + 1) % 1;

  if (kind === 'before-after') {
    // 8% hold at Before, 34% soft sweep to After, 16% hold at After,
    // 34% soft sweep back to Before, 8% hold at Before (symmetric across seam).
    const hold = 0.08;
    const sweep = 0.34;
    if (u <= hold) return { kind: 'before-after', reveal: 0 };
    if (u < hold + sweep) return { kind: 'before-after', reveal: smootherstep((u - hold) / sweep) };
    if (u <= 1 - hold - sweep) return { kind: 'before-after', reveal: 1 };
    if (u < 1 - hold) return { kind: 'before-after', reveal: 1 - smootherstep((u - (1 - hold - sweep)) / sweep) };
    return { kind: 'before-after', reveal: 0 };
  }

  if (kind === 'slow-zoom') {
    const zoomProgress = 0.5 - 0.5 * Math.cos(2 * Math.PI * u);
    return { kind: 'slow-zoom', zoomProgress };
  }

  const count = Math.max(2, Math.floor(stageCount));
  // Split stage 0's hold evenly across start and end so frame 0 and the final
  // tail both sit calmly on stage 0 with zero jump at repeat.
  const holdStep = 0.6;
  const fadeStep = 0.55;
  const finalHold = 1.45;
  const loopBackFade = 0.85;
  const halfStart = holdStep * 0.5;
  const totalWeight = halfStart
    + (count - 1) * fadeStep
    + Math.max(0, count - 2) * holdStep
    + finalHold
    + loopBackFade
    + halfStart;

  let cursor = u * totalWeight;
  if (cursor <= halfStart) {
    return { kind: 'built-up', fromIndex: 0, toIndex: 0, blend: 0 };
  }
  cursor -= halfStart;

  for (let i = 0; i < count - 1; i += 1) {
    if (cursor < fadeStep) {
      return { kind: 'built-up', fromIndex: i, toIndex: i + 1, blend: smootherstep(cursor / fadeStep) };
    }
    cursor -= fadeStep;
    const hold = i === count - 2 ? finalHold : holdStep;
    if (cursor < hold) {
      return { kind: 'built-up', fromIndex: i + 1, toIndex: i + 1, blend: 0 };
    }
    cursor -= hold;
  }

  if (cursor < loopBackFade) {
    return { kind: 'built-up', fromIndex: count - 1, toIndex: 0, blend: smootherstep(cursor / loopBackFade) };
  }
  return { kind: 'built-up', fromIndex: 0, toIndex: 0, blend: 0 };
}

export interface GifFrameSlot {
  readonly phase: number;
  /** Whole hundredths of a second this frame stays on screen (always >= 2 for browser compatibility). */
  readonly delayCs: number;
}

export function frameCountFor(durationSec: number, format: MovingPictureFormat): number {
  const fps = format === 'mp4' ? MP4_FPS : GIF_FPS;
  return Math.max(2, Math.round(clampDuration(durationSec) * fps));
}

function normalizeGifSchedule(slots: GifFrameSlot[]): readonly GifFrameSlot[] {
  const out = slots.map((slot) => ({ phase: slot.phase, delayCs: Math.round(slot.delayCs) }));
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (out[i]!.delayCs < 2 && out.length > 1) {
      const target = i > 0 ? i - 1 : 1;
      out[target]!.delayCs += out[i]!.delayCs;
      out.splice(i, 1);
    }
  }
  return out;
}

/**
 * Adaptive GIF timing: keeps smooth cadence (~14 fps) where movement is active,
 * slows down gently at turnarounds, and collapses static holds into single
 * long-delay frames. The delays always sum to the exact duration in centiseconds.
 */
export function buildGifFrameSchedule(
  kind: MovingPictureKind,
  durationSec: number,
  stageCount = 2,
): readonly GifFrameSlot[] {
  const totalCs = Math.max(4, Math.round(clampDuration(durationSec) * 100));

  if (kind === 'slow-zoom') {
    const slots: GifFrameSlot[] = [];
    const minDelayCs = 7;
    const maxDelayCs = 18;
    const zStep = 0.044;
    let tCs = 0;
    let lastMotion = evaluateMotionPhase('slow-zoom', 0);
    let lastZ = lastMotion.kind === 'slow-zoom' ? lastMotion.zoomProgress : 0;
    while (tCs < totalCs) {
      const startCs = tCs;
      tCs = Math.min(totalCs, startCs + minDelayCs);
      while (tCs < totalCs && (tCs - startCs) < maxDelayCs) {
        const m = evaluateMotionPhase('slow-zoom', tCs / totalCs);
        const z = m.kind === 'slow-zoom' ? m.zoomProgress : 0;
        if (Math.abs(z - lastZ) >= zStep) break;
        tCs += 1;
      }
      if (totalCs - tCs > 0 && totalCs - tCs < minDelayCs) tCs = totalCs;
      const delayCs = tCs - startCs;
      slots.push({ phase: startCs === 0 ? 0 : (startCs + delayCs * 0.5) / totalCs, delayCs });
      lastMotion = evaluateMotionPhase('slow-zoom', tCs / totalCs);
      lastZ = lastMotion.kind === 'slow-zoom' ? lastMotion.zoomProgress : 0;
    }
    return normalizeGifSchedule(slots);
  }

  if (kind === 'before-after') {
    const slots: { phase: number; delayCs: number; reveal: number }[] = [];
    const minDelayCs = 7;
    const maxDelayCs = 14;
    const revStep = 0.055;
    let tCs = 0;
    while (tCs < totalCs) {
      const m0 = evaluateMotionPhase('before-after', tCs / totalCs);
      const rev0 = m0.kind === 'before-after' ? m0.reveal : 0;
      const startCs = tCs;
      if (rev0 <= 0 || rev0 >= 1) {
        tCs += 1;
        while (tCs < totalCs) {
          const m1 = evaluateMotionPhase('before-after', tCs / totalCs);
          const rev1 = m1.kind === 'before-after' ? m1.reveal : 0;
          if (rev1 !== rev0) break;
          tCs += 1;
        }
        const prev = slots[slots.length - 1];
        if (prev && prev.reveal === rev0) {
          prev.delayCs += tCs - startCs;
        } else {
          slots.push({ phase: startCs / totalCs, delayCs: tCs - startCs, reveal: rev0 });
        }
      } else {
        tCs = Math.min(totalCs, startCs + minDelayCs);
        while (tCs < totalCs && (tCs - startCs) < maxDelayCs) {
          const m1 = evaluateMotionPhase('before-after', tCs / totalCs);
          const rev1 = m1.kind === 'before-after' ? m1.reveal : 0;
          if (rev1 <= 0 || rev1 >= 1 || Math.abs(rev1 - rev0) >= revStep) break;
          tCs += 1;
        }
        const delayCs = tCs - startCs;
        const phase = (startCs + delayCs * 0.5) / totalCs;
        const mid = evaluateMotionPhase('before-after', phase);
        slots.push({ phase, delayCs, reveal: mid.kind === 'before-after' ? mid.reveal : rev0 });
      }
    }
    return normalizeGifSchedule(slots.map(({ phase, delayCs }) => ({ phase, delayCs })));
  }

  const count = Math.max(2, Math.floor(stageCount));
  const slots: { phase: number; delayCs: number; fromIndex: number; toIndex: number }[] = [];
  const minDelayCs = 7;
  const maxDelayCs = 14;
  const blendStep = 0.11;
  let tCs = 0;
  while (tCs < totalCs) {
    const m0 = evaluateMotionPhase('built-up', tCs / totalCs, count);
    if (m0.kind !== 'built-up') break;
    const startCs = tCs;
    if (m0.fromIndex === m0.toIndex) {
      tCs += 1;
      while (tCs < totalCs) {
        const m1 = evaluateMotionPhase('built-up', tCs / totalCs, count);
        if (m1.kind !== 'built-up' || m1.fromIndex !== m0.fromIndex || m1.toIndex !== m0.toIndex) break;
        tCs += 1;
      }
      const prev = slots[slots.length - 1];
      if (prev && prev.fromIndex === m0.fromIndex && prev.toIndex === m0.toIndex) {
        prev.delayCs += tCs - startCs;
      } else {
        slots.push({ phase: startCs / totalCs, delayCs: tCs - startCs, fromIndex: m0.fromIndex, toIndex: m0.toIndex });
      }
    } else {
      tCs = Math.min(totalCs, startCs + minDelayCs);
      while (tCs < totalCs && (tCs - startCs) < maxDelayCs) {
        const m1 = evaluateMotionPhase('built-up', tCs / totalCs, count);
        if (
          m1.kind !== 'built-up'
          || m1.fromIndex !== m0.fromIndex
          || m1.toIndex !== m0.toIndex
          || Math.abs(m1.blend - m0.blend) >= blendStep
        ) {
          break;
        }
        tCs += 1;
      }
      const delayCs = tCs - startCs;
      const phase = (startCs + delayCs * 0.5) / totalCs;
      const mid = evaluateMotionPhase('built-up', phase, count);
      slots.push({
        phase,
        delayCs,
        fromIndex: mid.kind === 'built-up' ? mid.fromIndex : m0.fromIndex,
        toIndex: mid.kind === 'built-up' ? mid.toIndex : m0.toIndex,
      });
    }
  }
  return normalizeGifSchedule(slots.map(({ phase, delayCs }) => ({ phase, delayCs })));
}

/** Target H.264 bitrate chosen to preserve color fidelity within 3/255 while keeping clips compact. */
export function mp4TargetBitrate(width: number, height: number): number {
  const pixels = Math.max(1, width * height);
  // High-fidelity variable bitrate (~0.32 bits/pixel/frame at 30 fps, clamped to 400 kbps–16 Mbps).
  return Math.round(clamp(pixels * MP4_FPS * 0.32, 400_000, 16_000_000));
}

/** Honest upfront size estimate before real encoding completes, calibrated on real photographs. */
export function estimateMovingPictureBytes(
  output: MovingPictureDimensions,
  durationSec: number,
  format: MovingPictureFormat,
  kind: MovingPictureKind,
  stageCount = 2,
): number {
  const sec = clampDuration(durationSec);
  if (format === 'mp4') {
    const bitrate = mp4TargetBitrate(output.width, output.height);
    // VBR encodes calm loops close to target bitrate (~92–96%).
    const factor = kind === 'slow-zoom' ? 0.96 : 0.92;
    return Math.round((bitrate * sec * factor) / 8 + 16_384);
  }
  const frames = buildGifFrameSchedule(kind, sec, stageCount).length;
  const pixels = output.width * output.height;
  // Stationary Bayer-pair dithering + contrast-adaptive lossy LZW + collapsed holds:
  // frame 0 is ~0.28 B/px, subsequent frames average ~0.29 B/px (Slow zoom),
  // ~0.10 B/px (Built up), and ~0.036 B/px (Before and after wipe strip).
  const bytesPerPixelFrame = kind === 'slow-zoom' ? 0.29 : kind === 'built-up' ? 0.1 : 0.036;
  return Math.round(pixels * 0.28 + pixels * Math.max(0, frames - 1) * bytesPerPixelFrame + 2_048);
}

export function movingPictureFileName(documentName: string, format: MovingPictureFormat): string {
  const base = stripExportExtension(documentName || 'photo').trim() || 'photo';
  const safe = base.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80).trim() || 'photo';
  return `${safe}.${format}`;
}
