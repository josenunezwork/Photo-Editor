import type { ReadbackPixels } from '@/engine/Compositor';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { RgbaColor } from '@/lib/color/color';
import { integerSourceToDocumentOffset, layerDocumentBounds, prepareSourceToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import { resampleBilinear, type CarveImage } from '@/lib/bilinearResample';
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
 * Shared selection-fill core for Content-Aware Fill (PatchMatch) and Smooth Fill
 * (Poisson). Pure (no GPU): crops the layer to the selection's bounding box plus
 * a source margin, builds the hole mask (mapping the document selection into
 * layer-local coords exactly like the cut path), runs `fill` at a bounded working
 * resolution (OR-downsampling the mask so no original hole content survives an
 * upscale), and returns a new full-layer pixel buffer with only the hole pixels
 * replaced (alpha preserved).
 */
export function fillSelectionRegion(
  layer: Layer,
  sourcePixels: ReadbackPixels,
  selection: Selection,
  config: RegionFillConfig,
  fill: RegionFillFn,
): RegionFillResult {
  if (!selection.bounds) {
    return { skip: { message: 'Make a selection first.', tone: 'info' } };
  }
  const sourceSize = layerSourceSize(layer);
  const layerW = sourceSize.w;
  const layerH = sourceSize.h;

  const displayedBounds = layerDocumentBounds(layer);
  const hit = intersectRects(displayedBounds, selection.bounds);
  if (!hit || hit.w < 1 || hit.h < 1) {
    return { skip: { message: 'The selection does not overlap the active layer.', tone: 'info' } };
  }

  let selectedX0 = layerW;
  let selectedY0 = layerH;
  let selectedX1 = -1;
  let selectedY1 = -1;

  const mapPoint = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  const scan = selectionSourceRect(layer, layerW, layerH, selection.bounds, 0.5);
  if (scan) {
    for (let y = scan.y; y < scan.y + scan.h; y += 1) {
      for (let x = scan.x; x < scan.x + scan.w; x += 1) {
        const mapped = mapPoint(x + 0.5, y + 0.5, point);
        if (mapped && selectionValue(selection, point.x, point.y) > 0.5) {
          selectedX0 = Math.min(selectedX0, x);
          selectedY0 = Math.min(selectedY0, y);
          selectedX1 = Math.max(selectedX1, x);
          selectedY1 = Math.max(selectedY1, y);
        }
      }
    }
  }

  if (selectedX1 < selectedX0 || selectedY1 < selectedY0) {
    return { skip: { message: 'No selected pixels on the active layer.', tone: 'info' } };
  }

  const selectedWidth = selectedX1 - selectedX0 + 1;
  const selectedHeight = selectedY1 - selectedY0 + 1;
  const margin = config.margin(selectedWidth, selectedHeight);
  const rx0 = Math.max(0, selectedX0 - margin);
  const ry0 = Math.max(0, selectedY0 - margin);
  const rx1 = Math.min(layerW, selectedX1 + 1 + margin);
  const ry1 = Math.min(layerH, selectedY1 + 1 + margin);
  const regionW = rx1 - rx0;
  const regionH = ry1 - ry0;
  if (regionW < 3 || regionH < 3) {
    return { skip: { message: 'Selection is too small for this fill.', tone: 'info' } };
  }

  const region: CarveImage = { width: regionW, height: regionH, data: new Uint8ClampedArray(regionW * regionH * 4) };
  const holeMask = new Uint8Array(regionW * regionH);
  let holeCount = 0;
  for (let y = 0; y < regionH; y += 1) {
    for (let x = 0; x < regionW; x += 1) {
      const lx = rx0 + x;
      const ly = ry0 + y;
      const si = (ly * layerW + lx) * 4;
      const di = (y * regionW + x) * 4;
      region.data[di] = sourcePixels.data[si];
      region.data[di + 1] = sourcePixels.data[si + 1];
      region.data[di + 2] = sourcePixels.data[si + 2];
      region.data[di + 3] = sourcePixels.data[si + 3];
      if (mapPoint(lx + 0.5, ly + 0.5, point) && selectionValue(selection, point.x, point.y) > 0.5) {
        holeMask[y * regionW + x] = 1;
        holeCount += 1;
      }
    }
  }

  if (holeCount === 0) {
    return { skip: { message: 'No selected pixels on the active layer.', tone: 'info' } };
  }
  if (holeCount >= regionW * regionH) {
    return { skip: { message: 'This fill needs surrounding pixels to sample from.', tone: 'info' } };
  }

  const regionLongEdge = Math.max(regionW, regionH);
  const fillScale = regionLongEdge > config.cap ? config.cap / regionLongEdge : 1;

  let filledRegion: CarveImage;
  if (fillScale < 1) {
    const workW = Math.max(3, Math.round(regionW * fillScale));
    const workH = Math.max(3, Math.round(regionH * fillScale));
    const workImg = resampleBilinear(region, workW, workH);
    const workMask = new Uint8Array(workW * workH);
    let workHole = 0;
    for (let y = 0; y < regionH; y += 1) {
      const wy = Math.min(workH - 1, Math.floor(y * fillScale));
      for (let x = 0; x < regionW; x += 1) {
        if (holeMask[y * regionW + x]) {
          const wi = wy * workW + Math.min(workW - 1, Math.floor(x * fillScale));
          if (!workMask[wi]) workHole += 1;
          workMask[wi] = 1;
        }
      }
    }
    if (workHole >= workW * workH) {
      // OR-downsampling grew the hole until no boundary survived (only reachable
      // for a near-full selection on a very large canvas). Fall back to a full-res
      // fill, which the full-res hole<region guard guarantees has a boundary.
      filledRegion = fill(region, holeMask);
    } else {
      filledRegion = resampleBilinear(fill(workImg, workMask), regionW, regionH);
    }
  } else {
    filledRegion = fill(region, holeMask);
  }

  const output = new Uint8Array(sourcePixels.data);
  for (let y = 0; y < regionH; y += 1) {
    for (let x = 0; x < regionW; x += 1) {
      if (!holeMask[y * regionW + x]) continue;
      const di = ((ry0 + y) * layerW + (rx0 + x)) * 4;
      const si = (y * regionW + x) * 4;
      output[di] = filledRegion.data[si];
      output[di + 1] = filledRegion.data[si + 1];
      output[di + 2] = filledRegion.data[si + 2];
    }
  }
  return {
    output,
    rect: { x: selectedX0, y: selectedY0, w: selectedWidth, h: selectedHeight },
  };
}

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
