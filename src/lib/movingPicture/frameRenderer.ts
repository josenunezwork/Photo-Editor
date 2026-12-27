import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { computeCropRect, evaluateMotionPhase, type FocalPoint, type MovingPictureKind } from './movingPicturePlan';

export interface RgbaFrame {
  readonly width: number;
  readonly height: number;
  /** Tightly packed straight sRGB RGBA bytes (`width * height * 4`). */
  readonly data: Uint8ClampedArray;
}

export interface MovingPictureFrameSet {
  readonly after: RgbaFrame;
  readonly before: RgbaFrame | null;
  readonly stages: readonly RgbaFrame[];
}

// The wipe and the fades mix light, not its sRGB numbers, or their middle would be too dark. Tables make that quick.
const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const LINEAR_LUT_MAX = 16383;
const LINEAR_TO_SRGB = Uint8Array.from({ length: LINEAR_LUT_MAX + 1 }, (_, step) => Math.round(linearToSrgbChannel(step / LINEAR_LUT_MAX) * 255));

/** Lays a photo with see-through parts on white: neither file can keep them. An opaque photo comes back as it is. */
export function flattenRgbaOverWhite(source: RgbaFrame): RgbaFrame {
  const { data: from, height, width } = source;
  let isOpaque = true;
  for (let i = 3; i < from.length && isOpaque; i += 4) isOpaque = from[i] === 255;
  if (isOpaque) return source;

  const out = new Uint8ClampedArray(from.length);
  for (let i = 0; i < from.length; i += 4) {
    const alpha = from[i + 3]! / 255;
    for (let c = i; c < i + 3; c += 1) {
      out[c] = LINEAR_TO_SRGB[Math.round((SRGB_TO_LINEAR[from[c]!]! * alpha + 1 - alpha) * LINEAR_LUT_MAX)]!;
    }
    out[i + 3] = 255;
  }
  return { width, height, data: out };
}

/**
 * Linear-light soft vertical wipe from Before to After.
 * `reveal = 0` shows 100% Before; `reveal = 1` shows 100% After.
 */
function compositeSoftWipe(
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  width: number,
  height: number,
  reveal: number,
  out: Uint8ClampedArray,
): void {
  if (reveal <= 0) {
    out.set(before);
    return;
  }
  if (reveal >= 1) {
    out.set(after);
    return;
  }

  const feather = Math.max(12, Math.round(width * 0.045));
  const edgeX = -feather + reveal * (width + 2 * feather);
  const invSpan = 1 / (2 * feather);

  const colAlpha = new Float32Array(width);
  let bandStart = width;
  let bandEnd = -1;
  for (let x = 0; x < width; x += 1) {
    const raw = (edgeX - x) * invSpan + 0.5;
    if (raw <= 0) {
      colAlpha[x] = 0;
    } else if (raw >= 1) {
      colAlpha[x] = 1;
    } else {
      colAlpha[x] = raw * raw * (3 - 2 * raw);
      if (x < bandStart) bandStart = x;
      if (x > bandEnd) bandEnd = x;
    }
  }

  const rowBytes = width * 4;
  const leftCopyBytes = bandStart > 0 && colAlpha[0] === 1 ? bandStart * 4 : 0;
  const rightCopyStart = bandEnd + 1;
  const rightCopyBytes = rightCopyStart < width ? (width - rightCopyStart) * 4 : 0;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * rowBytes;
    if (leftCopyBytes > 0) {
      out.set(after.subarray(rowOffset, rowOffset + leftCopyBytes), rowOffset);
    }
    if (bandEnd >= bandStart) {
      for (let x = bandStart; x <= bandEnd; x += 1) {
        const a = colAlpha[x]!;
        const inv = 1 - a;
        const p = rowOffset + x * 4;
        const lr = SRGB_TO_LINEAR[before[p]!]! * inv + SRGB_TO_LINEAR[after[p]!]! * a;
        const lg = SRGB_TO_LINEAR[before[p + 1]!]! * inv + SRGB_TO_LINEAR[after[p + 1]!]! * a;
        const lb = SRGB_TO_LINEAR[before[p + 2]!]! * inv + SRGB_TO_LINEAR[after[p + 2]!]! * a;
        out[p] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lr * LINEAR_LUT_MAX))]!;
        out[p + 1] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lg * LINEAR_LUT_MAX))]!;
        out[p + 2] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lb * LINEAR_LUT_MAX))]!;
        out[p + 3] = 255;
      }
    }
    if (rightCopyBytes > 0) {
      const rightOff = rowOffset + rightCopyStart * 4;
      out.set(before.subarray(rightOff, rightOff + rightCopyBytes), rightOff);
    }
  }
}

/** Linear-light crossfade between two equal-sized opaque RGBA frames. */
export function compositeLinearCrossfade(
  from: Uint8ClampedArray,
  to: Uint8ClampedArray,
  blend: number,
  out: Uint8ClampedArray,
): void {
  if (blend <= 0) {
    out.set(from);
    return;
  }
  if (blend >= 1) {
    out.set(to);
    return;
  }
  const inv = 1 - blend;
  const len = out.length;
  for (let p = 0; p < len; p += 4) {
    const lr = SRGB_TO_LINEAR[from[p]!]! * inv + SRGB_TO_LINEAR[to[p]!]! * blend;
    const lg = SRGB_TO_LINEAR[from[p + 1]!]! * inv + SRGB_TO_LINEAR[to[p + 1]!]! * blend;
    const lb = SRGB_TO_LINEAR[from[p + 2]!]! * inv + SRGB_TO_LINEAR[to[p + 2]!]! * blend;
    out[p] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lr * LINEAR_LUT_MAX))]!;
    out[p + 1] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lg * LINEAR_LUT_MAX))]!;
    out[p + 2] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lb * LINEAR_LUT_MAX))]!;
    out[p + 3] = 255;
  }
}

type Drawing = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function drawingOf(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const drawing = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!drawing) throw new Error('There is no room to draw the frames.');
  drawing.imageSmoothingQuality = 'high';
  return drawing;
}

/** Draws the frames, for the window and for both files: what plays there is what is saved. */
export interface MovingPictureFrameRenderer {
  setFocus(focus: FocalPoint): void;
  /** The frame at `phase` from 0 to 1. Its bytes are only good until the next frame. */
  renderRgba(phase: number): Uint8ClampedArray;
  renderToContext(phase: number, target: Drawing): void;
  dispose(): void;
}

export function createMovingPictureRenderer({ focus: firstFocus, height, kind, sources, width }: {
  readonly sources: MovingPictureFrameSet;
  readonly kind: MovingPictureKind;
  readonly width: number;
  readonly height: number;
  readonly focus: FocalPoint;
}): MovingPictureFrameRenderer {
  const { after, before, stages } = sources;
  // The zoom moves over one picture. The others stand still and go from one picture to the next.
  const pictures = (kind === 'slow-zoom' ? [after] : kind === 'built-up' && stages.length > 1 ? stages : [before ?? after, after])
    .map((picture) => {
      const flat = flattenRgbaOverWhite(picture);
      const drawing = drawingOf(flat.width, flat.height);
      drawing.putImageData(new ImageData(new Uint8ClampedArray(flat.data), flat.width, flat.height), 0, 0);
      return drawing;
    });
  const scratch = drawingOf(width, height);
  const frame = new ImageData(width, height);
  let focus = firstFocus;
  let still: readonly Uint8ClampedArray[] = [];

  const drawCrop = (picture: OffscreenCanvasRenderingContext2D, zoom: number, target: Drawing) => {
    const crop = computeCropRect(after.width, after.height, width / height, focus, zoom);
    target.drawImage(picture.canvas, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  };
  const cropped = (picture: OffscreenCanvasRenderingContext2D, zoom: number) => {
    drawCrop(picture, zoom, scratch);
    return scratch.getImageData(0, 0, width, height).data;
  };
  const setFocus = (next: FocalPoint) => {
    focus = next;
    if (kind !== 'slow-zoom') still = pictures.map((picture) => cropped(picture, 0));
  };
  setFocus(firstFocus);

  const renderRgba = (phase: number): Uint8ClampedArray => {
    const motion = evaluateMotionPhase(kind, phase, pictures.length);
    if (motion.kind === 'slow-zoom') return cropped(pictures[0]!, motion.zoomProgress);
    if (motion.kind === 'before-after') compositeSoftWipe(still[0]!, still[1]!, width, height, motion.reveal, frame.data);
    else compositeLinearCrossfade(still[motion.fromIndex]!, still[motion.toIndex]!, motion.blend, frame.data);
    return frame.data;
  };

  return {
    setFocus,
    renderRgba,
    renderToContext(phase, target) {
      const motion = evaluateMotionPhase(kind, phase, pictures.length);
      if (motion.kind === 'slow-zoom') {
        target.imageSmoothingQuality = 'high';
        drawCrop(pictures[0]!, motion.zoomProgress, target);
        return;
      }
      renderRgba(phase);
      target.putImageData(frame, 0, 0);
    },
    dispose() {
      // Their memory goes back at once, not when the browser next tidies up.
      for (const { canvas } of [...pictures, scratch]) { canvas.width = 0; canvas.height = 0; }
    },
  };
}
