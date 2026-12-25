import type { ReadbackPixels } from '@/engine/Compositor';
import { type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { RgbaColor } from '@/lib/color/color';
import { integerSourceToDocumentOffset, prepareSourceToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import { type CarveImage } from '@/lib/bilinearResample';
import type { ToastTone } from '@/ui/canvas/CanvasActionsContext';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

export interface DrawableTarget {
  layer: Layer;
  kind: 'layer' | 'mask';
  width: number;
  height: number;
  offset: LocalPoint;
}

export function selectionValue(selection: Selection | null, x: number, y: number): number {
  if (!selection) {
    return 1;
  }

  const ix = Math.floor(x);
  const iy = Math.floor(y);

  if (ix < 0 || iy < 0 || ix >= selection.width || iy >= selection.height) {
    return 0;
  }

  return selection.data[iy * selection.width + ix] ?? 0;
}

/** Top-left source extent of the document region, including its boundary samples. */
export function selectionSourceRect(
  layer: Layer,
  width: number,
  height: number,
  bounds: RectShape,
  sampleOffset: number,
): RectShape | null {
  const full = { x: 0, y: 0, w: width, h: height };
  if (layer.size.w <= 0 || layer.size.h <= 0) return full;
  const right = bounds.x + bounds.w;
  const bottom = bounds.y + bounds.h;
  const corners = [
    tryDocumentToSourcePoint(layer, { x: bounds.x, y: bounds.y }),
    tryDocumentToSourcePoint(layer, { x: right, y: bounds.y }),
    tryDocumentToSourcePoint(layer, { x: right, y: bottom }),
    tryDocumentToSourcePoint(layer, { x: bounds.x, y: bottom }),
  ];
  // A projective horizon crossing invalidates the corner bound. The forward
  // map still decides each sample, so keep the full candidate extent then.
  if (!corners.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y))) return full;
  const points = corners.filter((point) => point !== null);
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  // Leave room for rounding in the inverse when a sample is on an edge.
  const pad = 1e-6;
  const x0 = Math.max(0, Math.ceil(Math.min(...xs) - sampleOffset - pad));
  const y0 = Math.max(0, Math.ceil(Math.min(...ys) - sampleOffset - pad));
  const x1 = Math.min(width, Math.floor(Math.max(...xs) - sampleOffset + pad) + 1);
  const y1 = Math.min(height, Math.floor(Math.max(...ys) - sampleOffset + pad) + 1);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/**
 * The part of a layer rectangle that the canvas shows: for each row its first pixel and the one after its last. Null
 * when the canvas shows all of it. A crop keeps what it cut away on the layer, and a straightened photo lies turned on
 * its canvas, so the canvas edge may run askew through the rectangle.
 */
export function canvasRows(layer: Layer, rect: RectShape, canvas: { readonly width: number; readonly height: number }): Int32Array | null {
  const mapPoint = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  const shown = (x: number, y: number): boolean => mapPoint(rect.x + x + 0.5, rect.y + y + 0.5, point)
    && point.x >= 0 && point.y >= 0 && point.x < canvas.width && point.y < canvas.height;
  const right = rect.w - 1;
  const bottom = rect.h - 1;
  if (shown(0, 0) && shown(right, 0) && shown(0, bottom) && shown(right, bottom)) return null;
  const rows = new Int32Array(rect.h * 2);
  for (let y = 0; y < rect.h; y += 1) {
    let from = 0;
    let to = rect.w;
    while (from < to && !shown(from, y)) from += 1;
    while (to > from && !shown(to - 1, y)) to -= 1;
    rows[y * 2] = from;
    rows[y * 2 + 1] = to;
  }
  return rows;
}

export interface SelectionEditCoverage {
  readonly rect: RectShape;
  /** One byte per source pixel. Null represents solid coverage. */
  readonly bytes: Uint8Array | null;
}

export function eraseCoverageForTarget(target: DrawableTarget, selection: Selection | null): SelectionEditCoverage | null {
  const { layer, width, height } = target;
  if (!selection) return { rect: { x: 0, y: 0, w: width, h: height }, bytes: null };
  if (!selection.bounds) return null;
  const rect = selectionSourceRect(layer, width, height, selection.bounds, 0.5);
  if (!rect) return null;

  const bytes = new Uint8Array(rect.w * rect.h);
  const mapPoint = prepareSourceToDocumentPoint(layer);
  const translation = integerSourceToDocumentOffset(layer);
  const offset = translation
    && rect.x + translation.x >= 0 && rect.y + translation.y >= 0
    && rect.x + translation.x + rect.w <= selection.width
    && rect.y + translation.y + rect.h <= selection.height
    ? translation : null;
  const point = { x: 0, y: 0 };
  let hasCoverage = false;
  let allSolid = true;

  for (let y = 0; y < rect.h; y += 1) {
    const sourceY = rect.y + y;
    const row = y * rect.w;
    const docY = offset ? sourceY + offset.y : 0;
    const docRow = docY * selection.width;
    for (let x = 0; x < rect.w; x += 1) {
      const sourceX = rect.x + x;
      const coverage = offset
        ? selection.data[docRow + sourceX + offset.x] ?? 0
        : mapPoint(sourceX + 0.5, sourceY + 0.5, point) ? selectionValue(selection, point.x, point.y) : 0;
      const value = Math.round(Math.min(1, Math.max(0, coverage)) * 255) || 0;
      bytes[row + x] = value;
      hasCoverage ||= value > 0;
      allSolid &&= value === 255;
    }
  }

  return hasCoverage ? { rect, bytes: allSolid ? null : bytes } : null;
}

/** Packed RGBA words (gray, gray, gray, 255) for each coverage byte, built endian-safe. */
function packedGrayLut(): Uint32Array {
  const lut = new Uint32Array(256);
  const bytes = new Uint8Array(4);
  const word = new Uint32Array(bytes.buffer);
  for (let value = 0; value < 256; value += 1) {
    bytes[0] = value;
    bytes[1] = value;
    bytes[2] = value;
    bytes[3] = 255;
    lut[value] = word[0];
  }
  return lut;
}

const OFF_LAYER = -1e9;

export function coverageFromSelection(
  target: DrawableTarget,
  region: Selection,
  documentSelection: Selection | null,
  regionIsDocumentSized: boolean,
): Uint8Array {
  const { width, height, layer } = target;
  const pixels = new Uint8Array(width * height * 4);
  const out = new Uint32Array(pixels.buffer);
  const lut = packedGrayLut();
  const toByte = (regionValue: number, docValue: number): number =>
    // Math.fround mirrors the Float32Array store the intermediate plane used.
    Math.round(Math.min(1, Math.max(0, Math.fround(regionValue * docValue))) * 255);
  const translation = integerSourceToDocumentOffset(layer);

  if (translation) {
    // Identity or integer translation: the pixel centre floors to the integer document pixel.
    for (let y = 0; y < height; y += 1) {
      const docY = y + translation.y;
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const docX = x + translation.x;
        const regionValue = regionIsDocumentSized
          ? selectionValue(region, docX, docY)
          : selectionValue(region, x, y);
        out[row + x] = lut[toByte(regionValue, selectionValue(documentSelection, docX, docY))];
      }
    }
    return pixels;
  }

  const mapPoint = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!mapPoint(x + 0.5, y + 0.5, point)) {
        point.x = OFF_LAYER;
        point.y = OFF_LAYER;
      }
      const regionValue = regionIsDocumentSized
        ? selectionValue(region, point.x, point.y)
        : selectionValue(region, x, y);
      out[row + x] = lut[toByte(regionValue, selectionValue(documentSelection, point.x, point.y))];
    }
  }
  return pixels;
}

/** Fills a region's hole pixels in place at a (possibly downscaled) resolution. */
type RegionFillFn = (region: CarveImage, holeMask: Uint8Array) => CarveImage;

interface RegionFillConfig {
  /** Source margin (px) added around the selection's bounding box, from the hole size. */
  margin: (holeW: number, holeH: number) => number;
  /** Working-resolution cap (long edge) the fill runs at; results upscale to exact. */
  cap: number;
}

type RegionFillResult =
  /**
   * `rect` is the exact bounding box (layer pixel space) of the selected pixels
   * the fill may have rewritten; every texel outside it is byte-identical to
   * `sourcePixels`. Callers use it to scope the upload and the retained history.
   */
  | { output: Uint8Array; rect: { x: number; y: number; w: number; h: number } }
  | { skip: { message: string; tone: ToastTone } };

/**
 * The average colour of the sample box. Each pixel counts by its own alpha, so
 * the empty pixels beside a cut-out edge do not darken the colour picked there.
 */
export function samplePixels(pixels: ReadbackPixels, x: number, y: number, sampleSize: number): RgbaColor | null {
  const centerX = Math.floor(x);
  const centerY = Math.floor(y);

  if (centerX < 0 || centerY < 0 || centerX >= pixels.width || centerY >= pixels.height) {
    return null;
  }

  const radius = Math.floor(Math.max(1, sampleSize) / 2);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let count = 0;

  for (let sampleY = centerY - radius; sampleY <= centerY + radius; sampleY += 1) {
    if (sampleY < 0 || sampleY >= pixels.height) {
      continue;
    }

    for (let sampleX = centerX - radius; sampleX <= centerX + radius; sampleX += 1) {
      if (sampleX < 0 || sampleX >= pixels.width) {
        continue;
      }

      const offset = (sampleY * pixels.width + sampleX) * 4;
      const alpha = pixels.data[offset + 3] ?? 255;
      r += (pixels.data[offset] ?? 0) * alpha;
      g += (pixels.data[offset + 1] ?? 0) * alpha;
      b += (pixels.data[offset + 2] ?? 0) * alpha;
      a += alpha;
      count += 1;
    }
  }

  if (count === 0) {
    return null;
  }
  const weight = Math.max(a, 1);

  return {
    r: r / weight / 255,
    g: g / weight / 255,
    b: b / weight / 255,
    a: a / count / 255,
  };
}

export function hasVisibleAlpha(pixels: Uint8Array): boolean {
  for (let index = 3; index < pixels.length; index += 4) {
    if ((pixels[index] ?? 0) > 0) {
      return true;
    }
  }

  return false;
}

export function intersectRects(a: RectShape, b: RectShape): RectShape | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);

  if (x1 <= x0 || y1 <= y0) {
    return null;
  }

  return {
    x: x0,
    y: y0,
    w: x1 - x0,
    h: y1 - y0,
  };
}

export type { RegionFillConfig, RegionFillFn, RegionFillResult };
