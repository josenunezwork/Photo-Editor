import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { interpolateRgbaLinearPremultiplied, linearToSrgbByteFast } from '@/lib/bilinearResample';
import type { SelectionEditCoverage } from '@/ui/canvas/pixelOps/coverage';
import { mergeInsideSelection } from '@/ui/canvas/pixelOps/wholeLayerFilterMerge';
import type { WholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { BM3D_LOUPE_HALO_PX, isGrainyNoiseParam, isJpegRepairParamActive, JPEG_REPAIR_HALO_PX } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';

/** The area the loupe shows, in photo pixels and in CSS pixels alike: that equality is what makes it 1:1. */
export const LOUPE_WIDTH = 308;
export const LOUPE_HEIGHT = 188;
/** On a low window the 100% view gives up this much so that Denoise's last slider stands clear of the footer. */
const LOW_LOUPE_HEIGHT = 144;
/** `PREVIEW_ROOM` in FilterDialog switches at the same height. */
const LOW_WINDOW = 780;

export function loupeHeightFor(windowHeight: number): number {
  return windowHeight < LOW_WINDOW ? LOW_LOUPE_HEIGHT : LOUPE_HEIGHT;
}

export interface PixelRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface PixelSize { readonly width: number; readonly height: number }

interface LoupeFilterSpec {
  /** How far, in the pixels the kernel sees, an input pixel can influence an output one. */
  readonly margin: (params: EditorCommandParameters) => number;
  /** When > 1, align the read rect's top-left corner down to a multiple of this (8 for JPEG's 8×8 grid). */
  readonly align?: (params: EditorCommandParameters) => number;
  /** Same value as the registry's `workingEdge` for this filter; a larger photo is filtered reduced, then enlarged. */
  readonly workingEdge?: number;
  /** The kernel needs the noise of the whole photo, which a crop cannot know. */
  readonly needsPhotoNoise?: boolean;
  /** The kernel fills clear pixels from the nearest visible one, however far away, so a crop with any is not exact. */
  readonly opaqueOnly?: boolean;
}

const whole = (params: EditorCommandParameters, name: string): number => Math.max(1, Math.floor(Number(params[name])));

/**
 * The filters a crop can reproduce exactly. A filter that reads the whole photo (a histogram, a palette, haze), or
 * draws a pattern placed from the photo's corner (halftone, hatching, cells), must stay out: its crop would differ
 * from what Apply writes. So must Painterly, whose running sums start at the photo's edge.
 */
export const LOUPE_FILTERS: Readonly<Record<string, LoupeFilterSpec>> = Object.freeze({
  anisotropicSmooth: { margin: (p) => whole(p, 'iterations'), workingEdge: 2048 },
  // Twice the window, because color is cleaned in two passes (photoDenoise.ts); on heavy grain BM3D searches 10 px
  // horizontally per pass on a 2-px grid (32 px across 2 passes, even-aligned); when whole-photo JPEG repair is active,
  // add its serial support radius and align to 8 px so block seams match Apply bit-for-bit.
  denoiseImage: {
    margin: (p) => Math.max(
      2 * (whole(p, 'patchRadius') + whole(p, 'searchRadius')),
      isGrainyNoiseParam(p.noise) ? BM3D_LOUPE_HALO_PX : 0,
    ) + (isJpegRepairParamActive(p.jpegRepair) ? JPEG_REPAIR_HALO_PX : 0),
    align: (p) => (isJpegRepairParamActive(p.jpegRepair) ? 8 : isGrainyNoiseParam(p.noise) ? 2 : 1),
    needsPhotoNoise: true,
  },
  generateNormalMap: { margin: () => 1 },
  inkSketch: { margin: (p) => Math.max(1, Math.ceil(Number(p.sigma) * Number(p.k) * 3)) },
  medianDenoise: { margin: (p) => whole(p, 'radius') },
  surfaceBlur: { margin: (p) => whole(p, 'radius'), workingEdge: 1600 },
  tvDenoise: { margin: (p) => whole(p, 'iterations') + 1, opaqueOnly: true, workingEdge: 1024 },
});

export interface LoupePlan {
  readonly region: PixelRect;
  /** The photo pixels to read: `region` plus everything that can influence it. */
  readonly read: PixelRect;
  readonly photo: PixelSize;
  /** The reduced photo the kernel runs on, and the part of it the crop needs; null when it runs at full size. */
  readonly reduced: { readonly size: PixelSize; readonly rect: PixelRect } | null;
}

function grow(rect: PixelRect, by: number, bounds: PixelSize, align = 1): PixelRect {
  const step = Math.max(1, Math.floor(align));
  const rawX = Math.max(0, rect.x - by);
  const rawY = Math.max(0, rect.y - by);
  const x = step > 1 ? Math.floor(rawX / step) * step : rawX;
  const y = step > 1 ? Math.floor(rawY / step) * step : rawY;
  return {
    x, y,
    w: Math.min(bounds.width, rect.x + rect.w + by) - x,
    h: Math.min(bounds.height, rect.y + rect.h + by) - y,
  };
}

/** Where pixel `at` of a side `to` long samples a side `from` long; the arithmetic of `resampleBilinearUncached`. */
function samplePosition(at: number, from: number, to: number): number {
  return Math.min(from - 1, Math.max(0, (at + 0.5) * (from / to) - 0.5));
}

/** The source pixels a bilinear resample reads to draw `rect` of the target. */
function sampledRect(rect: PixelRect, from: PixelSize, to: PixelSize): PixelRect {
  const x = Math.floor(samplePosition(rect.x, from.width, to.width));
  const y = Math.floor(samplePosition(rect.y, from.height, to.height));
  const right = Math.min(from.width - 1, Math.floor(samplePosition(rect.x + rect.w - 1, from.width, to.width)) + 1);
  const bottom = Math.min(from.height - 1, Math.floor(samplePosition(rect.y + rect.h - 1, from.height, to.height)) + 1);
  return { x, y, w: right - x + 1, h: bottom - y + 1 };
}

/** What to read and filter so that `region` comes out as Apply writes it, or null for a filter a crop cannot match. */
export function planLoupe(
  method: string, params: EditorCommandParameters, photo: PixelSize, region: PixelRect,
): LoupePlan | null {
  const spec = LOUPE_FILTERS[method];
  if (!spec || params.savedKernel !== undefined) return null;
  const margin = spec.margin(params);
  const align = spec.align?.(params) ?? 1;
  const longEdge = Math.max(photo.width, photo.height);
  if (spec.workingEdge === undefined || longEdge <= spec.workingEdge) {
    return { photo, read: grow(region, margin, photo, align), reduced: null, region };
  }
  const scale = spec.workingEdge / longEdge;
  const size = { width: Math.max(1, Math.round(photo.width * scale)), height: Math.max(1, Math.round(photo.height * scale)) };
  const rect = grow(sampledRect(region, size, photo), margin, size);
  return { photo, read: sampledRect(rect, photo, size), reduced: { rect, size }, region };
}

/** Draws `target` of a photo resampled from `from` to `to`, given only the `have` part of the source. */
function resampleRect(
  source: Uint8ClampedArray, have: PixelRect, from: PixelSize, to: PixelSize, target: PixelRect,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(target.w * target.h * 4);
  for (let row = 0; row < target.h; row += 1) {
    const sy = samplePosition(target.y + row, from.height, to.height);
    const y0 = Math.floor(sy), fy = sy - y0;
    const top = (y0 - have.y) * have.w, bottom = (Math.min(from.height - 1, y0 + 1) - have.y) * have.w;
    for (let column = 0; column < target.w; column += 1) {
      const sx = samplePosition(target.x + column, from.width, to.width);
      const x0 = Math.floor(sx), fx = sx - x0;
      const left = x0 - have.x, right = Math.min(from.width - 1, x0 + 1) - have.x;
      interpolateRgbaLinearPremultiplied(
        source, out, (row * target.w + column) * 4, linearToSrgbByteFast,
        (top + left) * 4, (1 - fx) * (1 - fy), (top + right) * 4, fx * (1 - fy),
        (bottom + left) * 4, (1 - fx) * fy, (bottom + right) * 4, fx * fy,
      );
    }
  }
  return out;
}

/** Copies `rect` out of `pixels`, which hold the `have` part of the same image. */
export function cropPixels(pixels: Uint8ClampedArray, have: PixelRect, rect: PixelRect): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let row = 0; row < rect.h; row += 1) {
    const start = ((rect.y - have.y + row) * have.w + rect.x - have.x) * 4;
    out.set(pixels.subarray(start, start + rect.w * 4), row * rect.w * 4);
  }
  return out;
}

export function containsRect(outer: PixelRect, inner: PixelRect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y
    && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

/** The part of the selection's coverage inside `region`, placed relative to it; null when it misses the region. */
function regionCoverage({ rect, bytes }: SelectionEditCoverage, region: PixelRect): SelectionEditCoverage | null {
  const x = Math.max(rect.x, region.x), y = Math.max(rect.y, region.y);
  const w = Math.min(rect.x + rect.w, region.x + region.w) - x, h = Math.min(rect.y + rect.h, region.y + region.h) - y;
  if (w <= 0 || h <= 0) return null;
  let part: Uint8Array | null = null;
  if (bytes) {
    part = new Uint8Array(w * h);
    for (let row = 0; row < h; row += 1) {
      const start = (y - rect.y + row) * rect.w + x - rect.x;
      part.set(bytes.subarray(start, start + w), row * w);
    }
  }
  return { rect: { x: x - region.x, y: y - region.y, w, h }, bytes: part };
}

/** True when this crop cannot match Apply because it holds clear pixels (see `opaqueOnly`). */
export function loupeCropIsRefused(method: string, read: Uint8ClampedArray): boolean {
  if (!LOUPE_FILTERS[method]?.opaqueOnly) return false;
  for (let at = 3; at < read.length; at += 4) if (read[at] === 0) return true;
  return false;
}

/** The pixels to hand the filter, a fresh copy each time because the worker takes them away. */
export function loupeKernelInput(plan: LoupePlan, read: Uint8ClampedArray): PixelSize & { readonly pixels: Uint8ClampedArray } {
  if (!plan.reduced) return { width: plan.read.w, height: plan.read.h, pixels: read.slice() };
  const { rect, size } = plan.reduced;
  return { width: rect.w, height: rect.h, pixels: resampleRect(read, plan.read, plan.photo, size, rect) };
}

/** The region as Apply writes it, from the filter's output for `loupeKernelInput`. */
export function loupeResult(
  plan: LoupePlan, read: Uint8ClampedArray, filtered: Uint8ClampedArray, coverage: WholeLayerFilterCoverage,
): Uint8ClampedArray {
  const { photo, reduced, region } = plan;
  const original = cropPixels(read, plan.read, region);
  if (coverage === 'none') return original;
  let result: Uint8ClampedArray;
  if (reduced) {
    result = resampleRect(filtered, reduced.rect, reduced.size, photo, region);
    // Apply keeps the photo's own alpha through the round trip.
    for (let at = 3; at < result.length; at += 4) result[at] = original[at]!;
  } else {
    result = cropPixels(filtered, plan.read, region);
  }
  if (coverage === 'whole') return result;
  const inside = regionCoverage(coverage, region);
  return inside ? mergeInsideSelection(original, result, region.w, inside) : original;
}

/** The loupe's rectangle around `center`, kept inside the photo. */
export function loupeRegion(center: { readonly x: number; readonly y: number }, photo: PixelSize, height: number): PixelRect {
  const w = Math.min(LOUPE_WIDTH, photo.width), h = Math.min(height, photo.height);
  return {
    x: Math.max(0, Math.min(photo.width - w, Math.round(center.x - w / 2))),
    y: Math.max(0, Math.min(photo.height - h, Math.round(center.y - h / 2))),
    w, h,
  };
}

/** A step between neighbours smaller than this is noise or a gradient, not detail. */
const DETAIL_FLOOR = 6;

/**
 * The centre, in photo pixels, of the most detailed loupe-sized area, read from the small preview sample. Looks only
 * inside `within` (the selection, in sample pixels) when given. A plain photo gives its middle.
 */
export function mostDetailedPoint(
  sample: PixelSize & { readonly data: Uint8Array | Uint8ClampedArray }, photo: PixelSize, within: PixelRect | null,
): { x: number; y: number } {
  const { width, height, data } = sample;
  const area = within ?? { x: 0, y: 0, w: width, h: height };
  const scaleX = photo.width / width, scaleY = photo.height / height;
  const cell = Math.max(2, Math.round(Math.min(LOUPE_WIDTH / scaleX, LOUPE_HEIGHT / scaleY) / 2));
  const columns = Math.max(1, Math.ceil(area.w / cell)), rows = Math.max(1, Math.ceil(area.h / cell));
  const sums = new Float64Array(columns * rows);
  const luma = (at: number) => data[at]! * 0.2126 + data[at + 1]! * 0.7152 + data[at + 2]! * 0.0722;
  for (let y = area.y; y < Math.min(area.y + area.h, height - 1); y += 1) {
    for (let x = area.x; x < Math.min(area.x + area.w, width - 1); x += 1) {
      const at = (y * width + x) * 4, right = at + 4, below = at + width * 4;
      // An outline against clear pixels is not detail in the photo.
      if (data[at + 3] === 0 || data[right + 3] === 0 || data[below + 3] === 0) continue;
      const here = luma(at), step = Math.abs(luma(right) - here) + Math.abs(luma(below) - here);
      if (step < DETAIL_FLOOR) continue;
      const slot = Math.floor((y - area.y) / cell) * columns + Math.floor((x - area.x) / cell);
      sums[slot] = sums[slot]! + step;
    }
  }
  let best = 0, bestX = area.x + area.w / 2, bestY = area.y + area.h / 2;
  // Windows of two cells by two, the size of the loupe, one cell apart.
  for (let row = 0; row < Math.max(1, rows - 1); row += 1) {
    for (let column = 0; column < Math.max(1, columns - 1); column += 1) {
      let total = 0;
      for (let dy = 0; dy < Math.min(2, rows); dy += 1) {
        for (let dx = 0; dx < Math.min(2, columns); dx += 1) total += sums[(row + dy) * columns + column + dx]!;
      }
      if (total <= best) continue;
      best = total;
      bestX = Math.min(area.x + area.w, area.x + (column + 1) * cell);
      bestY = Math.min(area.y + area.h, area.y + (row + 1) * cell);
    }
  }
  return { x: bestX * scaleX, y: bestY * scaleY };
}
