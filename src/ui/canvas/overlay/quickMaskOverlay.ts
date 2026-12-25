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
const FULL_TINT_ALPHA = 0x80;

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

/** Neighboring raster pixels further apart in alpha than this have an edge between or in them; in a softer ramp the middle is right to within a few levels. */
const EDGE_ALPHA_STEP = 16;
/** An edge is followed to the pixels beside it that differ by more than this. */
const EDGE_ALPHA_TRACE = 4;
/** Below a fifth of full size about this many photo pixels along each side of a raster pixel are read, not all. The present shader reads the same ones. */
const SAMPLES_PER_SIDE = 5;

// Packed pixels are kept as numbers with a sign, the kind the browser calculates fastest with.
const packedTint = (coverage: number, clearTint: number): number => (coverage < 1 ? (Math.round(TINT_ALPHA_SCALE * (1 - coverage)) << 24) | clearTint : clearTint);
const apart = (a: number, b: number, step: number): boolean => Math.abs((a >>> 24) - (b >>> 24)) > step;

/** Raster pixels that lie on the photo: columns `x0` up to `x1`, rows `y0` up to `y1`. */
interface RasterArea { x0: number; y0: number; x1: number; y1: number }

// Reused like the X scratch; every entry is back at 0 when a rasterization ends.
let notedScratch = new Uint8Array(0);

/**
 * Zoomed out, a raster pixel covers several photo pixels, and the one under its middle draws every edge in steps. So a
 * pixel with an edge in it gets the average of all that lies under it, the sum the present shader takes
 * (`inspectedCoverage`): the tint then looks the same at rest, during a stroke and after it. Averaging everywhere would
 * read the whole photo for each stroke. Edges are noted while the tint is written, where a pixel differs from the one
 * before it: an outline that closes, or leaves on the right, shows along a row, and one that crosses from the left shows
 * in the first column. From there each is followed from pixel to pixel.
 */
class TintEdges {
  private readonly found: number[] = [];
  private readonly noted: Uint8Array;

  constructor(private readonly out32: Uint32Array, private readonly width: number, private readonly area: RasterArea) {
    if (notedScratch.length < out32.length) notedScratch = new Uint8Array(out32.length);
    this.noted = notedScratch;
  }

  get count(): number {
    return this.found.length;
  }

  note(at: number): void {
    if (this.noted[at]) return;
    this.noted[at] = 1;
    this.found.push(at);
  }

  forget(): void {
    for (const at of this.found) this.noted[at] = 0;
    this.found.length = 0;
  }

  /** After `mostReads` photo pixels the rest stay as written: the middle read, or what a pixel showed before. */
  smooth(rasterScale: number, docSize: QuickMaskSizeLike, { zoom, panX, panY }: QuickMaskViewportLike, mostReads: number, read: (docX: number, docY: number) => number): void {
    const { found, out32, width } = this;
    if (found.length === 0) return;
    const { x0, y0, x1, y1 } = this.area;
    const stride = Math.max(1, Math.ceil(1 / (zoom * rasterScale * SAMPLES_PER_SIDE) - 0.01));
    const columns = coverAlong(x0, x1, rasterScale, panX, zoom, docSize.width, stride);
    const rows = coverAlong(y0, y1, rasterScale, panY, zoom, docSize.height, stride);
    const most = mostReads / (1 / (zoom * rasterScale * stride) + 1) ** 2;
    // The list grows while it is read.
    for (let index = 0; index < found.length && index < most; index += 1) {
      const at = found[index]!;
      const x = at % width;
      const y = (at - x) / width;
      const c = (x - x0) * 5;
      const r = (y - y0) * 5;
      const left = columns[c]!;
      const right = columns[c + 1]!;
      const bottom = rows[r + 1]!;
      let sum = 0;
      for (let py = rows[r]!, share = rows[r + 2]!; py <= bottom; py += stride) {
        let line = read(left, py) * columns[c + 2]!;
        for (let px = left + stride; px < right; px += stride) line += read(px, py);
        if (columns[c + 3]! > 0) line += read(right, py) * columns[c + 3]!;
        sum += line * share;
        share = py + stride < bottom ? 1 : rows[r + 3]!;
      }
      const before = out32[at]!;
      const pixel = packedTint(sum / (columns[c + 4]! * rows[r + 4]!), before & 0xffffff);
      out32[at] = pixel;
      if (x > x0) this.follow(at - 1, pixel, before);
      if (x + 1 < x1) this.follow(at + 1, pixel, before);
      if (y > y0) this.follow(at - width, pixel, before);
      if (y + 1 < y1) this.follow(at + width, pixel, before);
    }
    this.forget();
  }

  private follow(to: number, pixel: number, before: number): void {
    const beside = this.out32[to]!;
    if (apart(pixel, beside, EDGE_ALPHA_TRACE) || apart(before, beside, EDGE_ALPHA_TRACE)) this.note(to);
  }
}

/**
 * For each raster pixel `from` up to `to` along one axis five numbers: the first and the last photo pixel under it, how
 * much of each of the two lies there (0 for a last one that is not read), and what the ones read come to together.
 */
function coverAlong(from: number, to: number, rasterScale: number, pan: number, zoom: number, docLength: number, stride: number): Float64Array {
  const cover = new Float64Array((to - from) * 5);
  const side = 0.5 / (zoom * rasterScale);
  for (let i = from; i < to; i += 1) {
    const middle = ((i + 0.5) / rasterScale - pan) / zoom;
    // Cut off at the photo's border, but never to less than one of its pixels.
    const low = Math.min(Math.max(middle - side, 0), docLength - 1);
    const high = Math.max(Math.min(middle + side, docLength), 1);
    const first = Math.floor(low);
    const last = Math.ceil(high) - 1;
    const at = (i - from) * 5;
    cover[at] = first;
    cover[at + 1] = last;
    cover[at + 2] = Math.min(high, first + 1) - low;
    cover[at + 3] = last > first && (last - first) % stride === 0 ? high - last : 0;
    cover[at + 4] = cover[at + 2]! + cover[at + 3]! + Math.max(0, Math.ceil((last - first) / stride) - 1);
  }
  return cover;
}

/** Whether a raster pixel covers more than one photo pixel, so that edges need averaging. The present shader draws the line in the same place. */
function coversSeveral(zoom: number, rasterScale: number): boolean {
  return zoom * rasterScale * 1.01 <= 1;
}

/** The raster rows whose middle lies on the photo, from the first up to the one after the last. */
function rowsOnPhoto(from: number, to: number, rasterScale: number, panY: number, zoom: number, docHeight: number): [number, number] {
  let first = to;
  let end = from;
  for (let y = from; y < to; y += 1) {
    const docY = Math.floor(((y + 0.5) / rasterScale - panY) / zoom);
    if (docY < 0 || docY >= docHeight) continue;
    first = Math.min(first, y);
    end = y + 1;
  }
  return [first, end];
}

function writeTintZoomedOut(
  out32: Uint32Array,
  width: number,
  area: RasterArea,
  rasterScale: number,
  selection: Selection,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  docXTable: Int32Array,
  clearTint: number,
): void {
  const { x0, y0, x1, y1 } = area;
  const { data } = selection;
  const docWidth = docSize.width;
  const fullTint = clearTint | (FULL_TINT_ALPHA << 24);
  const edges = new TintEdges(out32, width, area);
  // Outside the selection's own box all is unselected.
  const box = selection.bounds ?? { x: 0, y: 0, w: 0, h: 0 };
  let from = x0;
  while (from < x1 && docXTable[from]! < box.x) from += 1;
  let to = x1;
  while (to > from && docXTable[to - 1]! >= box.x + box.w) to -= 1;

  for (let y = y0; y < y1; y += 1) {
    const docY = Math.floor(((y + 0.5) / rasterScale - viewport.panY) / viewport.zoom);
    const docRow = docY * docWidth;
    const row = y * width;
    const inBox = from < to && docY >= box.y && docY < box.y + box.h;
    out32.fill(fullTint, row + x0, row + (inBox ? from : x1));
    if (inBox) {
      // Runs of one value are written without judging every pixel again.
      let last = 0;
      let alpha = FULL_TINT_ALPHA;
      let pixel = fullTint;
      for (let x = from; x < to; x += 1) {
        const coverage = data[docRow + docXTable[x]!]!;
        if (coverage !== last) {
          const next = coverage < 1 ? Math.round(TINT_ALPHA_SCALE * (1 - coverage)) | 0 : 0;
          if ((next - alpha > EDGE_ALPHA_STEP || alpha - next > EDGE_ALPHA_STEP) && x > x0) {
            edges.note(row + x - 1);
            edges.note(row + x);
          }
          last = coverage;
          alpha = next;
          pixel = (next << 24) | clearTint;
        }
        out32[row + x] = pixel;
      }
      out32.fill(fullTint, row + to, row + x1);
      if (to < x1 && apart(fullTint, pixel, EDGE_ALPHA_STEP)) {
        edges.note(row + to - 1);
        edges.note(row + to);
      }
    }
    if (y > y0 && apart(out32[row + x0]!, out32[row - width + x0]!, EDGE_ALPHA_STEP)) {
      edges.note(row - width + x0);
      edges.note(row + x0);
    }
    if (edges.count > 4_000 + ((y - y0) * (x1 - x0)) / 40) {
      edges.forget();
      writeSpeckledTint(out32, width, area, rasterScale, data, docSize, viewport, clearTint);
      return;
    }
  }
  edges.smooth(rasterScale, docSize, viewport, Infinity, (docX, docY) => data[docY * docWidth + docX]!);
}

/** With edges everywhere (a photo's brightness as a selection) following them costs too much: each raster pixel gets the average of four photo pixels, spread evenly under it. */
function writeSpeckledTint(
  out32: Uint32Array,
  width: number,
  { x0, y0, x1, y1 }: RasterArea,
  rasterScale: number,
  data: Float32Array,
  docSize: QuickMaskSizeLike,
  { zoom, panX, panY }: QuickMaskViewportLike,
  clearTint: number,
): void {
  const quarter = 0.25 / (zoom * rasterScale);
  const pick = (at: number, pan: number, offset: number, docLength: number): number =>
    Math.min(Math.max(Math.floor(((at + 0.5) / rasterScale - pan) / zoom + offset), 0), docLength - 1);
  const columns = new Int32Array((x1 - x0) * 2);
  for (let x = x0; x < x1; x += 1) {
    columns[(x - x0) * 2] = pick(x, panX, -quarter, docSize.width);
    columns[(x - x0) * 2 + 1] = pick(x, panX, quarter, docSize.width);
  }
  for (let y = y0; y < y1; y += 1) {
    const upper = pick(y, panY, -quarter, docSize.height) * docSize.width;
    const lower = pick(y, panY, quarter, docSize.height) * docSize.width;
    const row = y * width + x0;
    for (let i = 0; i < x1 - x0; i += 1) {
      const left = columns[i * 2]!;
      const right = columns[i * 2 + 1]!;
      out32[row + i] = packedTint((data[upper + left]! + data[upper + right]! + data[lower + left]! + data[lower + right]!) / 4, clearTint);
    }
  }
}

/** The region under a stroke, zoomed out. Where the stroke has not been a pixel keeps what it shows: that may be an average already. */
function composeTintZoomedOut(
  out32: Uint32Array,
  width: number,
  area: RasterArea,
  rasterScale: number,
  docSize: QuickMaskSizeLike,
  viewport: QuickMaskViewportLike,
  docXs: Int32Array,
  clearTint: number,
  strokeAt: (docX: number, docY: number) => number,
  composedAt: (docX: number, docY: number, stroke: number) => number,
): void {
  const { x0, y0, x1, y1 } = area;
  const edges = new TintEdges(out32, width, area);
  let firstAlpha = 0;
  let firstTouched = false;
  for (let y = y0; y < y1; y += 1) {
    const docY = Math.floor(((y + 0.5) / rasterScale - viewport.panY) / viewport.zoom);
    // Each pixel is held against the one before it, the first of a row against the first of the row above.
    let alphaBefore = firstAlpha;
    let touchedBefore = firstTouched;
    for (let x = x0; x < x1; x += 1) {
      const at = y * width + x;
      const docX = docXs[x - x0]!;
      const stroke = strokeAt(docX, docY);
      const touched = stroke > 0;
      const composed = composedAt(docX, docY, stroke);
      const alpha = composed < 1 ? Math.round(TINT_ALPHA_SCALE * (1 - composed)) | 0 : 0;
      const step = alpha - alphaBefore;
      if ((step > EDGE_ALPHA_STEP || step < -EDGE_ALPHA_STEP) && (touched || touchedBefore) && (x > x0 || y > y0)) {
        edges.note(x > x0 ? at - 1 : at - width);
        edges.note(at);
      }
      if (x === x0) {
        firstAlpha = alpha;
        firstTouched = touched;
      }
      alphaBefore = alpha;
      touchedBefore = touched;
      if (touched) out32[at] = (alpha << 24) | clearTint;
    }
  }
  // Enough for the rim of a brush of any size; a selection with edges everywhere is left at the middle reads beyond that.
  const mostReads = 20_000 + (x1 - x0) * (y1 - y0);
  edges.smooth(rasterScale, docSize, viewport, mostReads, (docX, docY) => composedAt(docX, docY, strokeAt(docX, docY)));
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
    if (coversSeveral(zoom, rasterScale) && selLen >= docWidth * docHeight) {
      const [yStart, yEnd] = rowsOnPhoto(0, height, rasterScale, panY, zoom, docHeight);
      if (!alreadyZeroed) {
        out32.fill(0, 0, yStart * width);
        for (let y = yStart; y < yEnd; y += 1) {
          out32.fill(0, y * width, y * width + xStart);
          out32.fill(0, y * width + xEnd, (y + 1) * width);
        }
        out32.fill(0, yEnd * width);
      }
      writeTintZoomedOut(out32, width, { x0: xStart, y0: yStart, x1: xEnd, y1: yEnd }, rasterScale, selection, docSize, viewport, docXTable, clearTint);
      return;
    }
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

  if (out32 && coversSeveral(viewport.zoom, scale)) {
    const [top, bottom] = rowsOnPhoto(y0, y1, scale, viewport.panY, viewport.zoom, docSize.height);
    composeTintZoomedOut(
      out32,
      tint.width,
      { x0: x0 + validStart, y0: top, x1: x0 + validEnd, y1: bottom },
      scale,
      docSize,
      viewport,
      docXTable.subarray(validStart),
      clearTint,
      (docX, docY) => (flatCoverage ? flatCoverage[docY * docSize.width + docX] ?? 0 : (coverage as StrokeCoverageReader).coverageAt(docX, docY)),
      (docX, docY, stroke) => composeQuickMaskValue(baseData ? baseData[docY * docSize.width + docX] ?? 0 : 0, stroke, gray, kind, opacityFraction),
    );
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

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
