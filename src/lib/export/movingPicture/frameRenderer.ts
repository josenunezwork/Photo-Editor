import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import {
  computeCropRect,
  evaluateMotionPhase,
  type FocalPoint,
  type MovingPictureKind,
} from './movingPicturePlan';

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

// Precomputed sRGB <-> linear-light lookup tables built from the shared color
// transfer functions so wipes and layer fades blend in physical light quickly.
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  SRGB_TO_LINEAR[i] = srgbToLinearChannel(i / 255);
}

const LINEAR_LUT_MAX = 16383;
const LINEAR_TO_SRGB = new Uint8Array(LINEAR_LUT_MAX + 1);
for (let i = 0; i <= LINEAR_LUT_MAX; i += 1) {
  LINEAR_TO_SRGB[i] = Math.round(linearToSrgbChannel(i / LINEAR_LUT_MAX) * 255);
}

/** Flattens straight RGBA onto solid white in linear light so MP4/GIF frames have no alpha fringes. */
export function flattenRgbaOverWhite(source: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }): RgbaFrame {
  const len = source.width * source.height * 4;
  const src = source.data;

  // Fast-path opaque frames (every standard JPEG/photo) with zero pixel conversion or copy.
  let hasTransparency = false;
  for (let i = 3; i < len; i += 4) {
    if (src[i] !== 255) {
      hasTransparency = true;
      break;
    }
  }
  if (!hasTransparency) {
    if (src instanceof Uint8ClampedArray && src.length === len) {
      return { width: source.width, height: source.height, data: src };
    }
    if (src instanceof Uint8Array && src.length === len) {
      return {
        width: source.width,
        height: source.height,
        data: new Uint8ClampedArray(src.buffer, src.byteOffset, src.byteLength),
      };
    }
  }

  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    const a = src[i + 3] ?? 255;
    if (a >= 255) {
      out[i] = src[i]!;
      out[i + 1] = src[i + 1]!;
      out[i + 2] = src[i + 2]!;
      out[i + 3] = 255;
    } else if (a <= 0) {
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = 255;
    } else {
      const alpha = a / 255;
      const inv = 1 - alpha;
      const lr = SRGB_TO_LINEAR[src[i]!]! * alpha + inv;
      const lg = SRGB_TO_LINEAR[src[i + 1]!]! * alpha + inv;
      const lb = SRGB_TO_LINEAR[src[i + 2]!]! * alpha + inv;
      out[i] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lr * LINEAR_LUT_MAX))]!;
      out[i + 1] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lg * LINEAR_LUT_MAX))]!;
      out[i + 2] = LINEAR_TO_SRGB[Math.min(LINEAR_LUT_MAX, Math.round(lb * LINEAR_LUT_MAX))]!;
      out[i + 3] = 255;
    }
  }
  return { width: source.width, height: source.height, data: out };
}

/** Pure-JS bilinear crop + resize fallback for environments without OffscreenCanvas (e.g. unit tests). */
export function resampleCropBilinear(
  source: RgbaFrame,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  outW: number,
  outH: number,
  target?: Uint8ClampedArray,
): Uint8ClampedArray {
  const out = target && target.length === outW * outH * 4 ? target : new Uint8ClampedArray(outW * outH * 4);
  const src = source.data;
  const srcW = source.width;
  const srcH = source.height;
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let y = 0; y < outH; y += 1) {
    const sy = cropY + ((y + 0.5) * cropH) / outH - 0.5;
    const y0 = Math.max(0, Math.min(maxY, Math.floor(sy)));
    const y1 = Math.min(maxY, y0 + 1);
    const fy = Math.max(0, Math.min(1, sy - y0));
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;
    const dstRow = y * outW;

    for (let x = 0; x < outW; x += 1) {
      const sx = cropX + ((x + 0.5) * cropW) / outW - 0.5;
      const x0 = Math.max(0, Math.min(maxX, Math.floor(sx)));
      const x1 = Math.min(maxX, x0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));

      const i00 = (row0 + x0) * 4;
      const i10 = (row0 + x1) * 4;
      const i01 = (row1 + x0) * 4;
      const i11 = (row1 + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const dst = (dstRow + x) * 4;
      out[dst] = Math.round(src[i00]! * w00 + src[i10]! * w10 + src[i01]! * w01 + src[i11]! * w11);
      out[dst + 1] = Math.round(src[i00 + 1]! * w00 + src[i10 + 1]! * w10 + src[i01 + 1]! * w01 + src[i11 + 1]! * w11);
      out[dst + 2] = Math.round(src[i00 + 2]! * w00 + src[i10 + 2]! * w10 + src[i01 + 2]! * w01 + src[i11 + 2]! * w11);
      out[dst + 3] = 255;
    }
  }
  return out;
}

/**
 * Linear-light soft vertical wipe from Before to After.
 * `reveal = 0` shows 100% Before; `reveal = 1` shows 100% After.
 */
export function compositeSoftWipe(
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

type SurfaceCanvas = HTMLCanvasElement | OffscreenCanvas;
type Surface2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function createSurface(width: number, height: number): SurfaceCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

function releaseSurface(surface: SurfaceCanvas | null): void {
  if (surface && 'width' in surface) {
    surface.width = 0;
    surface.height = 0;
  }
}

function get2D(surface: SurfaceCanvas): Surface2D | null {
  return surface.getContext('2d', { willReadFrequently: true }) as Surface2D | null;
}

function frameToSurface(frame: RgbaFrame): SurfaceCanvas | null {
  const surface = createSurface(frame.width, frame.height);
  if (!surface) return null;
  const ctx = get2D(surface);
  if (!ctx) {
    releaseSurface(surface);
    return null;
  }
  ctx.putImageData(new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height), 0, 0);
  return surface;
}

function cropSurfaceToRgba(
  source: RgbaFrame,
  sourceSurface: SurfaceCanvas | null,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  outW: number,
  outH: number,
  scratchCtx: Surface2D | null,
): Uint8ClampedArray {
  if (sourceSurface) {
    if (scratchCtx) {
      scratchCtx.imageSmoothingEnabled = true;
      scratchCtx.imageSmoothingQuality = 'high';
      scratchCtx.drawImage(sourceSurface as CanvasImageSource, cropX, cropY, cropW, cropH, 0, 0, outW, outH);
      return scratchCtx.getImageData(0, 0, outW, outH).data;
    }
    const dst = createSurface(outW, outH);
    const ctx = dst ? get2D(dst) : null;
    if (dst && ctx) {
      try {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sourceSurface as CanvasImageSource, cropX, cropY, cropW, cropH, 0, 0, outW, outH);
        return ctx.getImageData(0, 0, outW, outH).data;
      } finally {
        releaseSurface(dst);
      }
    }
    releaseSurface(dst);
  }
  return resampleCropBilinear(source, cropX, cropY, cropW, cropH, outW, outH);
}

/**
 * Reusable frame renderer shared by both the live dialog preview and the MP4/GIF
 * encoders so the preview always plays the exact motion and framing exported.
 */
export interface MovingPictureFrameRenderer {
  readonly width: number;
  readonly height: number;
  /** Updates the focus/framing point in place without reallocating backing surfaces. */
  setFocus(nextFocus: FocalPoint): void;
  /** Renders the frame at `phase ∈ [0, 1)` into an RGBA buffer (reused across calls). */
  renderRgba(phase: number): Uint8ClampedArray;
  /** Renders the frame at `phase ∈ [0, 1)` directly onto a 2D canvas context. */
  renderToContext(phase: number, ctx: Surface2D): void;
  dispose(): void;
}

export function createMovingPictureRenderer(params: {
  readonly sources: MovingPictureFrameSet;
  readonly kind: MovingPictureKind;
  readonly width: number;
  readonly height: number;
  readonly focus: FocalPoint;
}): MovingPictureFrameRenderer {
  const { sources, kind, width, height } = params;
  let currentFocus = params.focus;
  const outAspect = width / height;
  const srcW = sources.after.width;
  const srcH = sources.after.height;

  // Flatten frames onto white in linear light here (inside the worker during export,
  // or on small <=960 px frames in preview) so the main thread never loops over 24 MP pixels.
  const ownedSurfaces = new Set<SurfaceCanvas>();
  const trackSurface = (surface: SurfaceCanvas | null): SurfaceCanvas | null => {
    if (surface) ownedSurfaces.add(surface);
    return surface;
  };

  const flatAfter = flattenRgbaOverWhite(sources.after);
  const afterSurface = trackSurface(frameToSurface(flatAfter));
  const scratchCanvas = trackSurface(createSurface(width, height));
  const scratchCtx = scratchCanvas ? get2D(scratchCanvas) : null;
  const frameBuf = new Uint8ClampedArray(width * height * 4);
  const frameImageData = typeof ImageData !== 'undefined' ? new ImageData(frameBuf, width, height) : null;

  let flatBefore: RgbaFrame | null = null;
  let beforeSurface: SurfaceCanvas | null = null;
  let flatStages: RgbaFrame[] = [];
  let stageSurfaces: Array<SurfaceCanvas | null> = [];

  if (kind === 'before-after') {
    const beforeSrc = sources.before ?? sources.after;
    flatBefore = beforeSrc === sources.after ? flatAfter : flattenRgbaOverWhite(beforeSrc);
    beforeSurface = beforeSrc === sources.after ? afterSurface : trackSurface(frameToSurface(flatBefore));
  } else if (kind === 'built-up') {
    const rawStages = sources.stages.length >= 2 ? sources.stages : [sources.before ?? sources.after, sources.after];
    flatStages = rawStages.map((stage) => (stage === sources.after ? flatAfter : flattenRgbaOverWhite(stage)));
    stageSurfaces = flatStages.map((stage) => (stage === flatAfter ? afterSurface : trackSurface(frameToSurface(stage))));
  }

  let beforeCropped: Uint8ClampedArray | null = null;
  let afterCropped: Uint8ClampedArray | null = null;
  let stagesCropped: Uint8ClampedArray[] = [];

  const updateStaticCrops = (): void => {
    const staticCrop = computeCropRect(srcW, srcH, outAspect, currentFocus, 0);
    if (kind === 'before-after') {
      afterCropped = cropSurfaceToRgba(
        flatAfter, afterSurface, staticCrop.x, staticCrop.y, staticCrop.width, staticCrop.height, width, height, scratchCtx,
      );
      beforeCropped = cropSurfaceToRgba(
        flatBefore!, beforeSurface, staticCrop.x, staticCrop.y, staticCrop.width, staticCrop.height, width, height, scratchCtx,
      );
    } else if (kind === 'built-up') {
      stagesCropped = flatStages.map((stage, idx) => cropSurfaceToRgba(
        stage, stageSurfaces[idx] ?? null, staticCrop.x, staticCrop.y, staticCrop.width, staticCrop.height, width, height, scratchCtx,
      ));
    }
  };

  if (kind !== 'slow-zoom') {
    updateStaticCrops();
  }

  const stageCount = Math.max(2, flatStages.length);

  const setFocus = (nextFocus: FocalPoint): void => {
    currentFocus = nextFocus;
    if (kind !== 'slow-zoom') {
      updateStaticCrops();
    }
  };

  const renderRgba = (phase: number): Uint8ClampedArray => {
    const motion = evaluateMotionPhase(kind, phase, stageCount);
    if (motion.kind === 'before-after') {
      compositeSoftWipe(beforeCropped!, afterCropped!, width, height, motion.reveal, frameBuf);
      return frameBuf;
    }
    if (motion.kind === 'built-up') {
      const from = stagesCropped[Math.min(stagesCropped.length - 1, motion.fromIndex)]!;
      const to = stagesCropped[Math.min(stagesCropped.length - 1, motion.toIndex)]!;
      compositeLinearCrossfade(from, to, motion.blend, frameBuf);
      return frameBuf;
    }
    const rect = computeCropRect(srcW, srcH, outAspect, currentFocus, motion.zoomProgress);
    if (afterSurface && scratchCtx) {
      scratchCtx.imageSmoothingEnabled = true;
      scratchCtx.imageSmoothingQuality = 'high';
      scratchCtx.drawImage(afterSurface as CanvasImageSource, rect.x, rect.y, rect.width, rect.height, 0, 0, width, height);
      const data = scratchCtx.getImageData(0, 0, width, height).data;
      frameBuf.set(data);
      return frameBuf;
    }
    return resampleCropBilinear(flatAfter, rect.x, rect.y, rect.width, rect.height, width, height, frameBuf);
  };

  const renderToContext = (phase: number, ctx: Surface2D): void => {
    const motion = evaluateMotionPhase(kind, phase, stageCount);
    if (motion.kind === 'slow-zoom' && afterSurface) {
      const rect = computeCropRect(srcW, srcH, outAspect, currentFocus, motion.zoomProgress);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(afterSurface as CanvasImageSource, rect.x, rect.y, rect.width, rect.height, 0, 0, width, height);
      return;
    }
    renderRgba(phase);
    if (frameImageData) {
      ctx.putImageData(frameImageData, 0, 0);
    }
  };

  const dispose = (): void => {
    for (const surface of ownedSurfaces) {
      releaseSurface(surface);
    }
    ownedSurfaces.clear();
  };

  return { width, height, setFocus, renderRgba, renderToContext, dispose };
}
