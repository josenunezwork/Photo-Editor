import { stripExportExtension } from '@/lib/export/exportFormats';

import {
  MP4_FPS,
  mp4TargetBitrate,
  type CropRect,
  type MovingPictureDimensions,
  type MovingPictureFormat,
} from './movingPicturePlan';

export type FilmTempo = 'slow' | 'medium' | 'brisk';
export type FilmShape = 'wide' | 'square' | 'tall';
export type FilmTitleStyle = 'card' | 'overlay' | 'editorial';
export type FilmCameraMoveKind = 'zoom-in' | 'zoom-out' | 'drift-left' | 'drift-right' | 'drift-in';

export const MIN_FILM_PHOTOS = 5;
export const MAX_FILM_PHOTOS = 60;
export const MIN_PHOTO_DURATION_SEC = 2.0;
export const MAX_PHOTO_DURATION_SEC = 4.0;
export const PHOTO_DURATION_STEP_SEC = 0.1;
/** GIF works well for short photo films; longer films save as MP4. */
export const MAX_GIF_FILM_DURATION_SEC = 25;
export const FILM_GIF_FPS = 15;
export const FILM_MP4_FPS = MP4_FPS;
export const FILM_AUDIO_FADE_OUT_SEC = 2.0;
/** The closest a calm movement comes, so what fits at rest still fits at its end. */
const WHOLE_PHOTO_ZOOM_ROOM = 1.1;

export interface FilmTempoSpec {
  readonly photoSec: number;
  readonly crossfadeSec: number;
  readonly titleCardSec: number;
  readonly titleOverlaySec: number;
  readonly closingSec: number;
  readonly motionAmount: number;
}

export const FILM_TEMPOS: Readonly<Record<FilmTempo, FilmTempoSpec>> = {
  slow: {
    photoSec: 3.8,
    crossfadeSec: 0.85,
    titleCardSec: 2.6,
    titleOverlaySec: 2.8,
    closingSec: 2.4,
    motionAmount: 0.88,
  },
  medium: {
    photoSec: 3.0,
    crossfadeSec: 0.65,
    titleCardSec: 2.2,
    titleOverlaySec: 2.4,
    closingSec: 2.0,
    motionAmount: 1.0,
  },
  brisk: {
    photoSec: 2.2,
    crossfadeSec: 0.45,
    titleCardSec: 1.8,
    titleOverlaySec: 2.0,
    closingSec: 1.7,
    motionAmount: 1.08,
  },
};

export interface PhotoSubjectFrame {
  /** Normalized 0..1 horizontal focus point (main subject or busiest region). */
  readonly focusX: number;
  /** Normalized 0..1 vertical focus point. */
  readonly focusY: number;
  /** Normalized 0..1 top of head or primary subject: camera crops stay at or above this margin. */
  readonly safeTopY?: number;
  /** Normalized 0..1 bottom of face/head so tight vertical crops keep the full head inside. */
  readonly safeBottomY?: number;
  /** Normalized 0..1 left edge of face/head so narrow tall crops never slice a face horizontally. */
  readonly safeLeftX?: number;
  /** Normalized 0..1 right edge of face/head so narrow tall crops never slice a face horizontally. */
  readonly safeRightX?: number;
  /** The bounds are of a thing, not of a head: a little of it may leave the frame. */
  readonly isObject?: boolean;
  /** True once Select Subject (or face detection) has refined this photo. */
  readonly fromSubjectModel?: boolean;
}

export const DEFAULT_PHOTO_SUBJECT: PhotoSubjectFrame = { focusX: 0.5, focusY: 0.45 };

export interface FilmPhotoSpec {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly subject: PhotoSubjectFrame;
}

export interface PlannedPhotoMotion {
  readonly move: FilmCameraMoveKind;
  readonly startCrop: CropRect;
  readonly endCrop: CropRect;
}

export interface FilmPhotoSegment {
  readonly index: number;
  readonly id: string;
  readonly srcWidth: number;
  readonly srcHeight: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly fadeInSec: number;
  readonly fadeOutSec: number;
  readonly motion: PlannedPhotoMotion;
}

export interface FilmTimeline {
  readonly totalDurationSec: number;
  readonly tempo: FilmTempo;
  readonly shape: FilmShape;
  readonly titleStyle: FilmTitleStyle;
  readonly titleStartSec: number;
  readonly titleEndSec: number;
  readonly hasTitle: boolean;
  readonly closingStartSec: number;
  readonly closingEndSec: number;
  readonly hasClosing: boolean;
  readonly crossfadeSec: number;
  readonly segments: readonly FilmPhotoSegment[];
}

export interface ActiveFilmPhoto {
  readonly index: number;
  readonly srcWidth: number;
  readonly srcHeight: number;
  readonly crop: CropRect;
  readonly alpha: number;
}

export interface FilmFrameState {
  readonly timeSec: number;
  readonly activePhotos: readonly ActiveFilmPhoto[];
  /** Opacity 0..1 of the opening title presentation. */
  readonly titleOpacity: number;
  /** Normalized 0..1 progress through the opening title presentation. */
  readonly titleProgress: number;
  /** True when the opening title is a standalone solid card (`card` style) rather than over photo 0. */
  readonly titleIsCard: boolean;
  /** Opacity 0..1 of the closing picture presentation. */
  readonly closingOpacity: number;
  /** Normalized 0..1 progress through the closing picture presentation. */
  readonly closingProgress: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function clampPhotoDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) return FILM_TEMPOS.medium.photoSec;
  const snapped = Math.round(seconds / PHOTO_DURATION_STEP_SEC) * PHOTO_DURATION_STEP_SEC;
  return clamp(snapped, MIN_PHOTO_DURATION_SEC, MAX_PHOTO_DURATION_SEC);
}

/** Exact output dimensions for the three film shapes across MP4 (1080p) and GIF (<= 800 px). */
export function filmOutputDimensions(shape: FilmShape, format: MovingPictureFormat): MovingPictureDimensions {
  if (format === 'mp4') {
    if (shape === 'square') return { width: 1080, height: 1080 };
    if (shape === 'tall') return { width: 1080, height: 1920 };
    return { width: 1920, height: 1080 };
  }
  if (shape === 'square') return { width: 720, height: 720 };
  if (shape === 'tall') return { width: 450, height: 800 };
  return { width: 800, height: 450 };
}

export function filmAspectRatio(shape: FilmShape): number {
  if (shape === 'square') return 1;
  if (shape === 'tall') return 9 / 16;
  return 16 / 9;
}

export function canSaveFilmAsGif(totalDurationSec: number): boolean {
  return totalDurationSec > 0 && totalDurationSec <= MAX_GIF_FILM_DURATION_SEC + 0.05;
}

export function filmFrameCount(totalDurationSec: number, format: MovingPictureFormat): number {
  const fps = format === 'mp4' ? FILM_MP4_FPS : FILM_GIF_FPS;
  return Math.max(2, Math.round(Math.max(0.5, totalDurationSec) * fps));
}

/**
 * True when a frame filled by the photo would cut what matters: any of a head, or more than a fifth of a thing.
 * Such a photo is shown whole instead, and the renderer lays its own soft colors beside it.
 */
export function showsWholePhoto(srcW: number, srcH: number, outAspect: number, subject: PhotoSubjectFrame): boolean {
  const { safeBottomY, safeLeftX, safeRightX, safeTopY } = subject;
  if (safeTopY === undefined || safeBottomY === undefined || safeLeftX === undefined || safeRightX === undefined) return false;
  const shown = subject.isObject ? 0.8 : 1;
  const seenW = Math.min(1, (srcH * outAspect) / srcW) / WHOLE_PHOTO_ZOOM_ROOM;
  const seenH = Math.min(1, srcW / outAspect / srcH) / WHOLE_PHOTO_ZOOM_ROOM;
  // Only the side that the shape cuts can ask for the whole photo.
  return srcW / srcH > outAspect
    ? (safeRightX - safeLeftX) * shown > seenW
    : (safeBottomY - safeTopY) * shown > seenH;
}

/**
 * Computes a crop rectangle inside `[0, srcW] × [0, srcH]` matching `outAspect`
 * at `scale >= 1`, centered on `(centerX, centerY)` while NEVER cutting off a detected head
 * (`safeTopY`..`safeBottomY`). When the head does not fit, the rectangle holds the whole photo and
 * reaches past two of its sides (`showsWholePhoto`).
 */
export function computeHeadSafeCropRect(
  srcW: number,
  srcH: number,
  outAspect: number,
  centerX: number,
  centerY: number,
  scale: number,
  subject: PhotoSubjectFrame,
): CropRect {
  const w = Math.max(1, srcW);
  const h = Math.max(1, srcH);
  const aspect = Number.isFinite(outAspect) && outAspect > 0 ? outAspect : w / h;
  const srcAspect = w / h;

  const byHeight = srcAspect > aspect !== showsWholePhoto(w, h, aspect, subject);
  const baseW = byHeight ? h * aspect : w;
  const baseH = byHeight ? h : w / aspect;
  const safeScale = Math.max(1, scale);
  const cropW = baseW / safeScale;
  const cropH = baseH / safeScale;

  const maxX = Math.max(0, w - cropW);
  const maxY = Math.max(0, h - cropH);

  let x = clamp(centerX * w - cropW / 2, 0, maxX);
  let y = clamp(centerY * h - cropH / 2, 0, maxY);

  // Horizontal head/subject protection: never slice a face/head left or right on narrow Tall/Square crops.
  if (
    subject.safeLeftX !== undefined
    && subject.safeRightX !== undefined
    && Number.isFinite(subject.safeLeftX)
    && Number.isFinite(subject.safeRightX)
  ) {
    const padX = Math.min(cropW * 0.1, w * 0.04);
    const leftEdge = Math.max(0, subject.safeLeftX * w - padX);
    const rightEdge = Math.min(w, subject.safeRightX * w + padX);
    const boxW = rightEdge - leftEdge;
    if (boxW <= cropW) {
      if (x > leftEdge) x = clamp(leftEdge, 0, maxX);
      if (x + cropW < rightEdge) x = clamp(rightEdge - cropW, 0, maxX);
    } else {
      const boxCenter = (leftEdge + rightEdge) / 2;
      x = clamp(boxCenter - cropW / 2, 0, maxX);
    }
  }

  // Vertical head protection: never let the top of the crop slice below `safeTopY - headroom`.
  if (subject.safeTopY !== undefined && Number.isFinite(subject.safeTopY)) {
    const headroomPx = Math.min(cropH * 0.12, h * 0.055);
    const maxAllowedTop = Math.max(0, subject.safeTopY * h - headroomPx);
    if (y > maxAllowedTop) {
      y = clamp(maxAllowedTop, 0, maxY);
    }
    if (subject.safeBottomY !== undefined && Number.isFinite(subject.safeBottomY)) {
      const chinPaddingPx = Math.min(cropH * 0.08, h * 0.03);
      const minBottom = Math.min(h, subject.safeBottomY * h + chinPaddingPx);
      if (y + cropH < minBottom) {
        // Keep the top of the head protected first; only shift down if headroom still allows it.
        const neededTop = Math.max(0, minBottom - cropH);
        y = clamp(Math.min(neededTop, maxAllowedTop), 0, maxY);
      }
    }
  }

  if (cropW > w) x = (w - cropW) / 2;
  if (cropH > h) y = (h - cropH) / 2;
  return { x, y, width: cropW, height: cropH };
}

/** Deterministic integer hash for repeatable calm camera variation per photo and seed. */
function hashSeed(index: number, variation: number): number {
  let h = ((index + 1) * 2654435761) ^ ((variation + 1) * 2246822519);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const MOVE_POOL: readonly FilmCameraMoveKind[] = [
  'zoom-in',
  'drift-left',
  'zoom-out',
  'drift-right',
  'drift-in',
];

function resolvedMoveIndex(index: number, variation: number): number {
  let prev = -1;
  let curr = 0;
  for (let i = 0; i <= index; i += 1) {
    curr = hashSeed(i, variation) % MOVE_POOL.length;
    if (curr === prev) curr = (curr + 1) % MOVE_POOL.length;
    prev = curr;
  }
  return curr;
}

/** Picks a calm, non-repeating cinema move for photo `index` under seed `variation`. */
export function planPhotoMotion(
  index: number,
  variation: number,
  srcW: number,
  srcH: number,
  outAspect: number,
  subject: PhotoSubjectFrame,
  motionAmount = 1.0,
): PlannedPhotoMotion {
  const h = hashSeed(index, variation);
  const planned = MOVE_POOL[resolvedMoveIndex(index, variation)]!;
  // A photo that stands whole has no room to drift, so it only comes closer.
  const move = planned.startsWith('drift') && showsWholePhoto(srcW, srcH, outAspect, subject) ? 'zoom-in' : planned;

  const fx = clamp(subject.focusX, 0.1, 0.9);
  const fy = clamp(subject.focusY, 0.1, 0.9);
  const zoomDelta = 0.085 * clamp(motionAmount, 0.6, 1.25);
  const driftSpan = 0.045 * clamp(motionAmount, 0.6, 1.25);

  // Scale horizontal drift by the visible crop width fraction so narrow Tall/Square crops never pan off the subject.
  const srcAspect = Math.max(0.1, srcW / Math.max(1, srcH));
  const safeOutAspect = Number.isFinite(outAspect) && outAspect > 0 ? outAspect : srcAspect;
  const visibleFracX = srcAspect > safeOutAspect ? safeOutAspect / srcAspect : 1;
  const panX = driftSpan * Math.min(1, visibleFracX * 0.9);
  const hasHead = subject.safeTopY !== undefined;
  const panY = hasHead ? 0.012 : 0.022 * motionAmount;

  let startX = fx;
  let startY = fy;
  let endX = fx;
  let endY = fy;
  let startScale = 1.0;
  let endScale = 1.0 + zoomDelta;

  if (move === 'zoom-in') {
    startX = fx + (0.5 - fx) * (0.25 * visibleFracX);
    startY = hasHead ? fy : fy + (0.5 - fy) * 0.22;
    endX = fx;
    endY = fy;
    startScale = 1.0;
    endScale = 1.0 + zoomDelta;
  } else if (move === 'zoom-out') {
    startX = fx;
    startY = fy;
    endX = fx + (0.5 - fx) * (0.25 * visibleFracX);
    endY = hasHead ? fy : fy + (0.5 - fy) * 0.22;
    startScale = 1.0 + zoomDelta;
    endScale = 1.0;
  } else if (move === 'drift-left') {
    startX = clamp(fx + panX * 0.75, 0.08, 0.92);
    endX = clamp(fx - panX * 0.25, 0.08, 0.92);
    startScale = 1.0 + zoomDelta * 0.68;
    endScale = 1.0 + zoomDelta * 0.85;
  } else if (move === 'drift-right') {
    startX = clamp(fx - panX * 0.75, 0.08, 0.92);
    endX = clamp(fx + panX * 0.25, 0.08, 0.92);
    startScale = 1.0 + zoomDelta * 0.68;
    endScale = 1.0 + zoomDelta * 0.85;
  } else {
    // Calm diagonal settle toward what matters.
    const dir = (h & 8) === 0 ? 1 : -1;
    startX = clamp(fx + dir * panX * 0.55, 0.08, 0.92);
    startY = clamp(fy + panY, 0.08, 0.92);
    endX = fx;
    endY = fy;
    startScale = 1.015;
    endScale = 1.0 + zoomDelta;
  }

  const startCrop = computeHeadSafeCropRect(srcW, srcH, outAspect, startX, startY, startScale, subject);
  const endCrop = computeHeadSafeCropRect(srcW, srcH, outAspect, endX, endY, endScale, subject);
  return { move, startCrop, endCrop };
}

/** Calm cinema easing: gentle departure and arrival, steady dolly glide through the middle. */
function calmEase(t: number): number {
  const u = clamp(t, 0, 1);
  const smooth = u * u * (3 - 2 * u);
  return u * 0.35 + smooth * 0.65;
}

function smootherstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function lerpCrop(a: CropRect, b: CropRect, t: number): CropRect {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    width: a.width + (b.width - a.width) * t,
    height: a.height + (b.height - a.height) * t,
  };
}

/** Builds the complete film timeline from photos, tempo, shape, title style, and movement variation seed. */
export function buildFilmTimeline(options: {
  readonly photos: readonly FilmPhotoSpec[];
  readonly tempo: FilmTempo;
  readonly shape: FilmShape;
  readonly titleStyle: FilmTitleStyle;
  readonly hasTitle: boolean;
  readonly hasClosing?: boolean;
  readonly variation: number;
}): FilmTimeline {
  const { photos, shape, tempo, titleStyle, variation } = options;
  const hasTitle = options.hasTitle;
  const hasClosing = options.hasClosing ?? true;
  const spec = FILM_TEMPOS[tempo];
  const outAspect = filmAspectRatio(shape);
  const crossfadeSec = spec.crossfadeSec;

  const titleStartSec = 0;
  const isStandaloneCard = hasTitle && titleStyle === 'card';
  let cursor = isStandaloneCard ? Math.max(0, spec.titleCardSec - crossfadeSec * 0.7) : 0;
  const segments: FilmPhotoSegment[] = [];

  for (let i = 0; i < photos.length; i += 1) {
    const photo = photos[i]!;
    const durationSec = clampPhotoDuration(photo.durationSec);
    const fadeInSec = i === 0 ? (isStandaloneCard ? crossfadeSec * 0.7 : 0.35) : Math.min(crossfadeSec, durationSec * 0.38);
    const fadeOutSec = i < photos.length - 1 ? Math.min(crossfadeSec, durationSec * 0.38) : (hasClosing ? Math.min(crossfadeSec * 0.85, durationSec * 0.35) : 0.4);
    const startSec = cursor;
    const endSec = startSec + durationSec;
    const motion = planPhotoMotion(i, variation, photo.width, photo.height, outAspect, photo.subject, spec.motionAmount);
    segments.push({
      index: i,
      id: photo.id,
      srcWidth: Math.max(1, photo.width),
      srcHeight: Math.max(1, photo.height),
      startSec,
      endSec,
      durationSec,
      fadeInSec,
      fadeOutSec,
      motion,
    });
    if (i < photos.length - 1) {
      cursor = endSec - fadeOutSec;
    } else {
      cursor = endSec;
    }
  }

  // Clamp non-card opening titles (Over photo / Framed) so they finish fading out cleanly
  // before photo 1 begins crossfading in, even under Brisk tempo or a 2.0 s photo 0.
  let titleEndSec = 0;
  if (hasTitle) {
    if (isStandaloneCard) {
      titleEndSec = spec.titleCardSec;
    } else if (segments.length > 1) {
      const seg0 = segments[0]!;
      titleEndSec = Math.min(spec.titleOverlaySec, Math.max(0.8, seg0.endSec - seg0.fadeOutSec));
    } else if (segments.length === 1) {
      titleEndSec = Math.min(spec.titleOverlaySec, segments[0]!.endSec);
    } else {
      titleEndSec = spec.titleOverlaySec;
    }
  }

  const closingOverlap = hasClosing && segments.length > 0 ? Math.min(crossfadeSec * 0.85, spec.closingSec * 0.45) : 0;
  const closingStartSec = hasClosing ? Math.max(0, cursor - closingOverlap) : cursor;
  const closingEndSec = hasClosing ? closingStartSec + spec.closingSec : cursor;
  const totalDurationSec = Math.max(0.5, closingEndSec);

  return {
    totalDurationSec,
    tempo,
    shape,
    titleStyle,
    titleStartSec,
    titleEndSec,
    hasTitle,
    closingStartSec,
    closingEndSec,
    hasClosing,
    crossfadeSec,
    segments,
  };
}

/** Evaluates which photos, crops, crossfade weights, title, and closing picture appear at `timeSec`. */
export function evaluateFilmAtTime(timeline: FilmTimeline, rawTimeSec: number): FilmFrameState {
  const timeSec = clamp(rawTimeSec, 0, timeline.totalDurationSec);
  const activePhotos: ActiveFilmPhoto[] = [];

  for (let i = 0; i < timeline.segments.length; i += 1) {
    const seg = timeline.segments[i]!;
    if (timeSec < seg.startSec || timeSec > seg.endSec) continue;
    const localT = (timeSec - seg.startSec) / Math.max(0.001, seg.durationSec);
    const crop = lerpCrop(seg.motion.startCrop, seg.motion.endCrop, calmEase(localT));

    let alpha = 1;
    if (i > 0 && seg.fadeInSec > 0 && timeSec < seg.startSec + seg.fadeInSec) {
      alpha = smootherstep((timeSec - seg.startSec) / seg.fadeInSec);
    } else if (i === 0 && timeline.titleStyle === 'card' && timeline.hasTitle && seg.fadeInSec > 0 && timeSec < seg.startSec + seg.fadeInSec) {
      alpha = smootherstep((timeSec - seg.startSec) / seg.fadeInSec);
    } else if (i === 0 && !timeline.hasTitle && seg.fadeInSec > 0 && timeSec < seg.startSec + seg.fadeInSec) {
      alpha = smootherstep((timeSec - seg.startSec) / seg.fadeInSec);
    }
    activePhotos.push({ index: seg.index, srcWidth: seg.srcWidth, srcHeight: seg.srcHeight, crop, alpha });
  }

  // Keep the last photo gently behind the closing picture during its overlap so there is no black flash.
  if (activePhotos.length === 0 && timeline.segments.length > 0 && timeSec >= timeline.closingStartSec) {
    const last = timeline.segments[timeline.segments.length - 1]!;
    activePhotos.push({ index: last.index, srcWidth: last.srcWidth, srcHeight: last.srcHeight, crop: last.motion.endCrop, alpha: 1 });
  }

  let titleOpacity = 0;
  let titleProgress = 0;
  const titleIsCard = timeline.hasTitle && timeline.titleStyle === 'card';
  if (timeline.hasTitle && timeline.titleEndSec > timeline.titleStartSec && timeSec <= timeline.titleEndSec) {
    const dur = timeline.titleEndSec - timeline.titleStartSec;
    titleProgress = clamp((timeSec - timeline.titleStartSec) / dur, 0, 1);
    const fadeIn = Math.min(0.45, dur * 0.22);
    const fadeOut = Math.min(0.65, dur * 0.30);
    const elapsed = timeSec - timeline.titleStartSec;
    const remaining = timeline.titleEndSec - timeSec;
    if (elapsed < fadeIn) titleOpacity = smootherstep(elapsed / fadeIn);
    else if (remaining < fadeOut) titleOpacity = smootherstep(remaining / fadeOut);
    else titleOpacity = 1;
  }

  let closingOpacity = 0;
  let closingProgress = 0;
  if (timeline.hasClosing && timeline.closingEndSec > timeline.closingStartSec && timeSec >= timeline.closingStartSec) {
    const dur = timeline.closingEndSec - timeline.closingStartSec;
    closingProgress = clamp((timeSec - timeline.closingStartSec) / dur, 0, 1);
    const fadeIn = Math.min(0.75, dur * 0.38);
    const elapsed = timeSec - timeline.closingStartSec;
    closingOpacity = elapsed < fadeIn ? smootherstep(elapsed / fadeIn) : 1;
  }

  return {
    timeSec,
    activePhotos,
    titleOpacity,
    titleProgress,
    titleIsCard,
    closingOpacity,
    closingProgress,
  };
}

/** Honest upfront file size estimate for a photo film before encoding. */
export function estimateFilmBytes(
  dims: MovingPictureDimensions,
  totalDurationSec: number,
  format: MovingPictureFormat,
  hasAudio: boolean,
): number {
  const sec = Math.max(1, totalDurationSec);
  if (format === 'mp4') {
    const videoBitrate = Math.min(8_000_000, mp4TargetBitrate(dims.width, dims.height));
    const audioBitrate = hasAudio ? 128_000 : 0;
    return Math.round(((videoBitrate * 0.85 + audioBitrate) * sec) / 8 + 32_768);
  }
  const frames = filmFrameCount(sec, 'gif');
  const pixels = dims.width * dims.height;
  return Math.round(pixels * 0.55 + pixels * Math.max(0, frames - 1) * 0.16 + 4_096);
}

export function filmFileName(title: string, format: MovingPictureFormat): string {
  const base = stripExportExtension(title || 'film').trim() || 'film';
  const safe = base.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80).trim() || 'film';
  return `${safe}.${format}`;
}

export function formatFilmClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString()}:${secs.toString().padStart(2, '0')}`;
}
