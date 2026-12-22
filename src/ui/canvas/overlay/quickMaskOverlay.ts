import type { StrokeCoverageReader } from '@/engine/gl/rasterTileRects';
import type { Selection } from '@/model/Selection';
import { clamp01 } from '@/model/Selection';
import { composeQuickMaskValue } from '@/tools/paint/quickMaskStroke';
import type { PaintToolKind, StrokeDirtyRect } from '@/tools/paint/brush';

/**
 * The Quick Mask tint at 50% opacity covering the UNSELECTED area, graded by
 * coverage so a feathered edge reads as a soft ramp. Alpha per pixel is
 * `0.5 x (1 - coverage)`. GIMP's red unless another color is chosen.
 */
export type TintRgb = readonly [number, number, number];
const DEFAULT_TINT: TintRgb = [255, 0, 0];
const TINT_MAX_ALPHA = 0.5;
// Exact in IEEE-754 (255 * 0.5 === 127.5); avoids per-pixel redundant multiply.
const TINT_ALPHA_SCALE = 255 * TINT_MAX_ALPHA;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 0x04;
/** Packed RGBA bytes on little-endian, with no alpha yet. */
const packTint = ([r, g, b]: TintRgb): number => (b << 16) | (g << 8) | r;
const FULL_ALPHA_U32 = 0x80000000;

// Reused across rasterizations so hoisting X document indices never allocates per frame.
let docXScratch = new Int32Array(0);

function ensureDocXScratch(length: number): Int32Array {
  if (docXScratch.length < length) {
    docXScratch = new Int32Array(length);
  }
  return docXScratch;
}

interface QuickMaskRasterGeometry {
  drawWidth: number;
  drawHeight: number;
  rasterScale: number;
  width: number;
  height: number;
}

function resolveQuickMaskRasterGeometry(
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  canvasSize: QuickMaskSizeLike,
  maxPixels: number,
): QuickMaskRasterGeometry | null {
  if (canvasSize.width <= 0 || canvasSize.height <= 0 || docSize.width <= 0 || docSize.height <= 0 || viewport.zoom <= 0) {
    return null;
  }

  const drawWidth = Math.max(1, Math.ceil(canvasSize.width));
  const drawHeight = Math.max(1, Math.ceil(canvasSize.height));
  const rasterScale = Math.min(1, Math.sqrt(maxPixels / (drawWidth * drawHeight)));
  const width = Math.max(1, Math.ceil(drawWidth * rasterScale));
  const height = Math.max(1, Math.ceil(drawHeight * rasterScale));
  return { drawWidth, drawHeight, rasterScale, width, height };
}

/**
 * Same ceiling class as `MAX_SELECTION_BOUNDARY_RASTER_PIXELS` in CanvasView:
 * the tint raster lives at overlay (screen) resolution and never exceeds this
 * many pixels, so a Print-preset document (145M px) can never make the tint
 * allocate document-resolution ImageData.
 */
export const QUICK_MASK_TINT_MAX_RASTER_PIXELS = 4_000_000;

export interface QuickMaskViewportLike {
  zoom: number;
  panX: number;
  panY: number;
}

export interface QuickMaskSizeLike {
  width: number;
  height: number;
}

/** The pure, canvas-free tint raster (node-testable). */
export interface QuickMaskTintPixels {
  /** RGBA bytes at raster resolution (`width x height`). */
  data: Uint8ClampedArray;
  rgb: TintRgb;
  width: number;
  height: number;
  /** Raster pixels per screen (CSS) pixel; 1 until the cap engages. */
  rasterScale: number;
  /** Blit size in CSS pixels (nearest-sampled, `imageSmoothingEnabled = false`). */
  drawWidth: number;
  drawHeight: number;
}

/** The canvas-backed tint the overlay draw loop blits. */
export interface QuickMaskTint extends QuickMaskTintPixels {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  image: ImageData;
}

function tintAlphaByte(coverage: number): number {
  return Math.round(TINT_ALPHA_SCALE * (1 - clamp01(coverage)));
}

function writeQuickMaskTintPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rasterScale: number,
  selection: Selection | null,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  alreadyZeroed: boolean,
  tint: TintRgb,
): void {
  const clearTint = packTint(tint);
  const fullTint = clearTint + FULL_ALPHA_U32;
  const docWidth = docSize.width;
  const docHeight = docSize.height;
  const panX = viewport.panX;
  const panY = viewport.panY;
  const zoom = viewport.zoom;
  const docXTable = ensureDocXScratch(width);

  // Hoist screen-X -> document-X mapping once per frame. Keep the exact
  // divisions (never reciprocal multiplies) so Math.floor boundaries stay
  // bit-identical to the per-pixel reference. Since zoom > 0 and rasterScale > 0,
  // valid X indices form one contiguous span [xStart, xEnd).
  let xStart = width;
  let xEnd = 0;
  for (let x = 0; x < width; x += 1) {
    const docX = Math.floor(((x + 0.5) / rasterScale - panX) / zoom);
    docXTable[x] = docX;
    if (docX >= 0 && docX < docWidth) {
      if (x < xStart) xStart = x;
      xEnd = x + 1;
    }
  }

  if (IS_LITTLE_ENDIAN && data.byteOffset % 4 === 0) {
    const out32 = new Uint32Array(data.buffer, data.byteOffset, width * height);

    if (xStart >= xEnd) {
      if (!alreadyZeroed) {
        out32.fill(0);
      }
      return;
    }

    if (!selection) {
      for (let y = 0; y < height; y += 1) {
        const docY = Math.floor(((y + 0.5) / rasterScale - panY) / zoom);
        const rasterRow = y * width;

        if (docY < 0 || docY >= docHeight) {
          if (!alreadyZeroed) {
            out32.fill(0, rasterRow, rasterRow + width);
          }
          continue;
        }

        if (!alreadyZeroed) {
          if (xStart > 0) out32.fill(0, rasterRow, rasterRow + xStart);
          if (xEnd < width) out32.fill(0, rasterRow + xEnd, rasterRow + width);
        }
        out32.fill(fullTint, rasterRow + xStart, rasterRow + xEnd);
      }
      return;
    }

    const selData = selection.data;
    const selLen = selData.length;
    const maxDocX = docXTable[xEnd - 1]!;
    let prevDocY = -1;
    let prevRasterRow = -1;

    for (let y = 0; y < height; y += 1) {
      const docY = Math.floor(((y + 0.5) / rasterScale - panY) / zoom);
      const rasterRow = y * width;

      if (docY < 0 || docY >= docHeight) {
        if (!alreadyZeroed) {
          out32.fill(0, rasterRow, rasterRow + width);
        }
        continue;
      }

      if (!alreadyZeroed) {
        if (xStart > 0) out32.fill(0, rasterRow, rasterRow + xStart);
        if (xEnd < width) out32.fill(0, rasterRow + xEnd, rasterRow + width);
      }

      if (docY === prevDocY) {
        out32.copyWithin(rasterRow + xStart, prevRasterRow + xStart, prevRasterRow + xEnd);
        continue;
      }

      const docRow = docY * docWidth;
      if (docRow + maxDocX < selLen) {
        for (let x = xStart; x < xEnd; x += 1) {
          const cov = selData[docRow + docXTable[x]!]!;
          if (cov <= 0) {
            out32[rasterRow + x] = fullTint;
          } else if (cov >= 1) {
            out32[rasterRow + x] = clearTint;
          } else if (cov > 0) {
            out32[rasterRow + x] = (Math.round(TINT_ALPHA_SCALE * (1 - cov)) << 24) | clearTint;
          } else {
            // NaN preserves clamp01(NaN) -> NaN -> Uint8ClampedArray alpha 0.
            out32[rasterRow + x] = clearTint;
          }
        }
      } else {
        for (let x = xStart; x < xEnd; x += 1) {
          const cov = selData[docRow + docXTable[x]!] ?? 0;
          if (cov <= 0) {
            out32[rasterRow + x] = fullTint;
          } else if (cov >= 1) {
            out32[rasterRow + x] = clearTint;
          } else if (cov > 0) {
            out32[rasterRow + x] = (Math.round(TINT_ALPHA_SCALE * (1 - cov)) << 24) | clearTint;
          } else {
            out32[rasterRow + x] = clearTint;
          }
        }
      }

      prevDocY = docY;
      prevRasterRow = rasterRow;
    }
    return;
  }

  // Fallback for big-endian or unaligned byte views.
  if (!alreadyZeroed) {
    data.fill(0);
  }
  if (xStart >= xEnd) {
    return;
  }

  for (let y = 0; y < height; y += 1) {
    const docY = Math.floor(((y + 0.5) / rasterScale - panY) / zoom);

    if (docY < 0 || docY >= docHeight) {
      continue;
    }

    const docRow = docY * docWidth;
    const rasterRow = y * width;

    for (let x = xStart; x < xEnd; x += 1) {
      const docX = docXTable[x]!;
      const coverage = selection ? selection.data[docRow + docX] ?? 0 : 0;
      const offset = (rasterRow + x) * 4;
      data[offset] = tint[0];
      data[offset + 1] = tint[1];
      data[offset + 2] = tint[2];
      data[offset + 3] = tintAlphaByte(coverage);
    }
  }
}

/**
 * Rasterize the quick-mask tint for the visible canvas at overlay resolution.
 *
 * Screen-space mapping follows `rasterSelectionBoundary`: the raster covers the
 * whole overlay canvas, scaled down uniformly once `maxPixels` would be
 * exceeded, and each raster pixel nearest-samples the document pixel under its
 * center. Pixels outside the document rect stay fully transparent (the
 * pasteboard is never tinted); inside it, a null selection means nothing is
 * selected, so the whole document tints at the full 50%.
 *
 * Returns `null` for degenerate canvas/document/viewport geometry.
 */
export function rasterizeQuickMaskTintPixels(
  selection: Selection | null,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  canvasSize: QuickMaskSizeLike,
  maxPixels = QUICK_MASK_TINT_MAX_RASTER_PIXELS,
  rgb: TintRgb = DEFAULT_TINT,
): QuickMaskTintPixels | null {
  const geometry = resolveQuickMaskRasterGeometry(docSize, viewport, canvasSize, maxPixels);

  if (!geometry) {
    return null;
  }

  const { drawWidth, drawHeight, rasterScale, width, height } = geometry;
  const data = new Uint8ClampedArray(width * height * 4);
  writeQuickMaskTintPixels(data, width, height, rasterScale, selection, docSize, viewport, true, rgb);
  return { data, rgb, width, height, rasterScale, drawWidth, drawHeight };
}

/**
 * Recompute the tint under an in-flight stroke's dirty rect (document space),
 * composing `coverage` over the committed base with the exact commit rule
 * (`composeQuickMaskValue` — imported, not duplicated). Only raster pixels
 * whose centers map into the rect's screen footprint (plus a 1px guard margin)
 * are rewritten; everything else is untouched. Returns the touched raster-space
 * rect for a bounded `putImageData`, or `null` when the rect misses the tint.
 *
 * `opacity` is the brush opacity in percent (0..100).
 */
export function refreshQuickMaskTintRegionPixels(
  tint: QuickMaskTintPixels,
  base: Selection | null,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  coverage: Float32Array | StrokeCoverageReader,
  dirtyRect: StrokeDirtyRect,
  gray: number,
  kind: PaintToolKind,
  opacity: number,
): StrokeDirtyRect | null {
  if (viewport.zoom <= 0 || dirtyRect.w <= 0 || dirtyRect.h <= 0) {
    return null;
  }

  const scale = tint.rasterScale;
  const x0 = Math.max(0, Math.floor((viewport.panX + dirtyRect.x * viewport.zoom) * scale) - 1);
  const y0 = Math.max(0, Math.floor((viewport.panY + dirtyRect.y * viewport.zoom) * scale) - 1);
  const x1 = Math.min(tint.width, Math.ceil((viewport.panX + (dirtyRect.x + dirtyRect.w) * viewport.zoom) * scale) + 1);
  const y1 = Math.min(tint.height, Math.ceil((viewport.panY + (dirtyRect.y + dirtyRect.h) * viewport.zoom) * scale) + 1);

  if (x1 <= x0 || y1 <= y0) {
    return null;
  }

  const opacityFraction = clamp01(opacity / 100);
  const flatCoverage = coverage instanceof Float32Array ? coverage : null;
  const baseData = base?.data ?? null;
  const spanWidth = x1 - x0;
  const docXTable = ensureDocXScratch(spanWidth);
  let validStart = spanWidth;
  let validEnd = 0;

  for (let i = 0; i < spanWidth; i += 1) {
    const docX = Math.floor((((x0 + i) + 0.5) / scale - viewport.panX) / viewport.zoom);
    docXTable[i] = docX;
    if (docX >= 0 && docX < docSize.width) {
      if (i < validStart) validStart = i;
      validEnd = i + 1;
    }
  }

  if (validStart >= validEnd) {
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  const clearTint = packTint(tint.rgb);
  const fullTint = clearTint + FULL_ALPHA_U32;
  const out32 = IS_LITTLE_ENDIAN && tint.data.byteOffset % 4 === 0
    ? new Uint32Array(tint.data.buffer, tint.data.byteOffset, tint.width * tint.height)
    : null;

  for (let y = y0; y < y1; y += 1) {
    const screenY = (y + 0.5) / scale;
    const docY = Math.floor((screenY - viewport.panY) / viewport.zoom);

    if (docY < 0 || docY >= docSize.height) {
      continue;
    }

    const docRow = docY * docSize.width;
    const rasterRow = y * tint.width;

    for (let i = validStart; i < validEnd; i += 1) {
      const docX = docXTable[i]!;
      const docIndex = docRow + docX;
      const strokeValue = flatCoverage ? (flatCoverage[docIndex] ?? 0) : (coverage as StrokeCoverageReader).coverageAt(docX, docY);
      const composed = composeQuickMaskValue(
        baseData ? baseData[docIndex] ?? 0 : 0,
        strokeValue,
        gray,
        kind,
        opacityFraction,
      );
      const x = x0 + i;
      if (out32) {
        if (composed <= 0) {
          out32[rasterRow + x] = fullTint;
        } else if (composed >= 1) {
          out32[rasterRow + x] = clearTint;
        } else if (composed > 0) {
          out32[rasterRow + x] = (Math.round(TINT_ALPHA_SCALE * (1 - composed)) << 24) | clearTint;
        } else {
          out32[rasterRow + x] = clearTint;
        }
      } else {
        const offset = (rasterRow + x) * 4;
        tint.data[offset] = tint.rgb[0];
        tint.data[offset + 1] = tint.rgb[1];
        tint.data[offset + 2] = tint.rgb[2];
        tint.data[offset + 3] = tintAlphaByte(composed);
      }
    }
  }

  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Canvas-backed wrapper for the overlay draw loop: rasterizes the tint directly
 * into an offscreen `ImageData` (reusing `reuse`'s canvas and `ImageData` when
 * supplied) and uploads it into the offscreen canvas sized at raster resolution.
 * The caller blits it at `drawWidth x drawHeight` with smoothing disabled.
 */
export function rasterizeQuickMaskTint(
  selection: Selection | null,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  canvasSize: QuickMaskSizeLike,
  maxPixels = QUICK_MASK_TINT_MAX_RASTER_PIXELS,
  reuse: QuickMaskTint | null = null,
  rgb: TintRgb = DEFAULT_TINT,
): QuickMaskTint | null {
  const geometry = resolveQuickMaskRasterGeometry(docSize, viewport, canvasSize, maxPixels);

  if (!geometry) {
    return null;
  }

  const { drawWidth, drawHeight, rasterScale, width, height } = geometry;
  let canvas: HTMLCanvasElement;
  let context: CanvasRenderingContext2D;
  let image: ImageData;
  let alreadyZeroed: boolean;

  if (reuse) {
    canvas = reuse.canvas;
    context = reuse.context;
    if (reuse.width === width && reuse.height === height && reuse.image.data.length === width * height * 4) {
      image = reuse.image;
      alreadyZeroed = false;
    } else {
      canvas.width = width;
      canvas.height = height;
      image = context.createImageData(width, height);
      alreadyZeroed = true;
    }
  } else {
    canvas = globalThis.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const createdContext = canvas.getContext('2d');

    if (!createdContext) {
      return null;
    }

    context = createdContext;
    // `createImageData` (the rasterSelectionBoundary precedent) sidesteps the
    // ImageData constructor's ArrayBuffer-only typed-array constraint. Writing
    // directly into `image.data` avoids allocating a second 5-15 MB buffer and
    // keeps the returned tint's `data` identical to `image.data`.
    image = context.createImageData(width, height);
    alreadyZeroed = true;
  }

  writeQuickMaskTintPixels(image.data, width, height, rasterScale, selection, docSize, viewport, alreadyZeroed, rgb);
  context.putImageData(image, 0, 0);

  return { data: image.data, rgb, width, height, rasterScale, drawWidth, drawHeight, canvas, context, image };
}

/**
 * In-place mid-stroke refresh of a canvas-backed tint: recomputes the raster
 * region under the stroke's cumulative dirty rect and re-uploads only that
 * region.
 */
export function refreshQuickMaskTintRegion(
  tint: QuickMaskTint,
  base: Selection | null,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  coverage: Float32Array | StrokeCoverageReader,
  dirtyRect: StrokeDirtyRect,
  gray: number,
  kind: PaintToolKind,
  opacity: number,
): void {
  const touched = refreshQuickMaskTintRegionPixels(tint, base, docSize, viewport, coverage, dirtyRect, gray, kind, opacity);

  if (!touched) {
    return;
  }

  tint.context.putImageData(tint.image, 0, 0, touched.x, touched.y, touched.w, touched.h);
}
