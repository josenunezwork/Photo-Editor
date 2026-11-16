import type { StrokeCoverageReader } from '@/engine/gl/rawTextureTileSnapshot';
import type { Selection } from '@/model/Selection';
import { clamp01 } from '@/model/Selection';
import { composeQuickMaskValue } from '@/tools/paint/quickMaskStroke';
import type { PaintToolKind, StrokeDirtyRect } from '@/tools/paint/brush';

/**
 * GIMP's default Quick Mask appearance: red at 50% opacity covering the
 * UNSELECTED area, graded by coverage so a feathered edge reads as a soft red
 * ramp. Alpha per pixel is `0.5 x (1 - coverage)`.
 */
const TINT_RED = 255;
const TINT_MAX_ALPHA = 0.5;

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
  return Math.round(255 * TINT_MAX_ALPHA * (1 - clamp01(coverage)));
}

/**
 * Rasterize the quick-mask tint for the visible canvas at overlay resolution.
 *
 * Screen-space mapping follows `rasterSelectionBoundary`: the raster covers the
 * whole overlay canvas, scaled down uniformly once `maxPixels` would be
 * exceeded, and each raster pixel nearest-samples the document pixel under its
 * center. Pixels outside the document rect stay fully transparent (the
 * pasteboard is never tinted); inside it, a null selection means nothing is
 * selected, so the whole document tints at the full 50% red.
 *
 * Returns `null` for degenerate canvas/document/viewport geometry.
 */
export function rasterizeQuickMaskTintPixels(
  selection: Selection | null,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  canvasSize: QuickMaskSizeLike,
  maxPixels = QUICK_MASK_TINT_MAX_RASTER_PIXELS,
): QuickMaskTintPixels | null {
  if (canvasSize.width <= 0 || canvasSize.height <= 0 || docSize.width <= 0 || docSize.height <= 0 || viewport.zoom <= 0) {
    return null;
  }

  const drawWidth = Math.max(1, Math.ceil(canvasSize.width));
  const drawHeight = Math.max(1, Math.ceil(canvasSize.height));
  const rasterScale = Math.min(1, Math.sqrt(maxPixels / (drawWidth * drawHeight)));
  const width = Math.max(1, Math.ceil(drawWidth * rasterScale));
  const height = Math.max(1, Math.ceil(drawHeight * rasterScale));
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const screenY = (y + 0.5) / rasterScale;
    const docY = Math.floor((screenY - viewport.panY) / viewport.zoom);

    if (docY < 0 || docY >= docSize.height) {
      continue;
    }

    const docRow = docY * docSize.width;
    const rasterRow = y * width;

    for (let x = 0; x < width; x += 1) {
      const screenX = (x + 0.5) / rasterScale;
      const docX = Math.floor((screenX - viewport.panX) / viewport.zoom);

      if (docX < 0 || docX >= docSize.width) {
        continue;
      }

      const coverage = selection ? selection.data[docRow + docX] ?? 0 : 0;
      const offset = (rasterRow + x) * 4;
      data[offset] = TINT_RED;
      data[offset + 3] = tintAlphaByte(coverage);
    }
  }

  return { data, width, height, rasterScale, drawWidth, drawHeight };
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

  for (let y = y0; y < y1; y += 1) {
    const screenY = (y + 0.5) / scale;
    const docY = Math.floor((screenY - viewport.panY) / viewport.zoom);

    if (docY < 0 || docY >= docSize.height) {
      continue;
    }

    const docRow = docY * docSize.width;
    const rasterRow = y * tint.width;

    for (let x = x0; x < x1; x += 1) {
      const screenX = (x + 0.5) / scale;
      const docX = Math.floor((screenX - viewport.panX) / viewport.zoom);

      if (docX < 0 || docX >= docSize.width) {
        continue;
      }

      const docIndex = docRow + docX;
      const strokeValue = flatCoverage ? (flatCoverage[docIndex] ?? 0) : (coverage as StrokeCoverageReader).coverageAt(docX, docY);
      const composed = composeQuickMaskValue(
        base ? base.data[docIndex] ?? 0 : 0,
        strokeValue,
        gray,
        kind,
        opacityFraction,
      );
      const offset = (rasterRow + x) * 4;
      tint.data[offset] = TINT_RED;
      tint.data[offset + 3] = tintAlphaByte(composed);
    }
  }

  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Canvas-backed wrapper for the overlay draw loop: rasterizes the tint and
 * uploads it into an offscreen canvas sized at raster resolution. The caller
 * blits it at `drawWidth x drawHeight` with smoothing disabled.
 */
export function rasterizeQuickMaskTint(
  selection: Selection | null,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  canvasSize: QuickMaskSizeLike,
  maxPixels = QUICK_MASK_TINT_MAX_RASTER_PIXELS,
): QuickMaskTint | null {
  const pixels = rasterizeQuickMaskTintPixels(selection, docSize, viewport, canvasSize, maxPixels);

  if (!pixels) {
    return null;
  }

  const canvas = globalThis.document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const context = canvas.getContext('2d');

  if (!context) {
    return null;
  }

  // `createImageData` (the rasterSelectionBoundary precedent) sidesteps the
  // ImageData constructor's ArrayBuffer-only typed-array constraint. The
  // returned tint's `data` IS `image.data`, so the region refresher's in-place
  // writes and the re-upload always read the same bytes.
  const image = context.createImageData(pixels.width, pixels.height);
  image.data.set(pixels.data);
  context.putImageData(image, 0, 0);

  return { ...pixels, data: image.data, canvas, context, image };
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
