import { integerSourceToDocumentOffset, prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { RectShape, Selection } from '@/model/Selection';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

import { intersectRects, selectionSourceRect, selectionValue, type DrawableTarget } from './coverage';

export interface BucketFillCoverage {
  /** Source-pixel rectangle that `bytes` covers; every pixel outside it has zero coverage. */
  readonly rect: RectShape;
  /**
   * One coverage byte per pixel of `rect` (the R channel `coverageToTextureBytes`
   * writes), or null when every pixel of `rect` is fully covered.
   */
  readonly bytes: Uint8Array | null;
  /** Tight bounding box of the non-zero coverage, in source pixels. */
  readonly dirtyRect: RectShape;
}

/**
 * Bucket Fill coverage for the filled area only.
 *
 * Gives the same bytes `coverageFromSelection` gives inside `rect`, and the
 * same `dirtyRect` a scan of that whole-layer buffer finds, without visiting
 * the rest of the layer: a small fill on a large photo costs the size of the
 * fill. `rect` comes from the region's and the selection's own bounds, which
 * hold every non-zero value, so no covered pixel is left out. Returns null
 * when nothing is covered.
 */
export function bucketFillCoverage(
  target: DrawableTarget,
  region: Selection,
  documentSelection: Selection | null,
  regionIsDocumentSized: boolean,
): BucketFillCoverage | null {
  const { layer, width, height } = target;
  if (!region.bounds || (documentSelection && !documentSelection.bounds)) return null;

  let rect: RectShape | null = regionIsDocumentSized
    ? selectionSourceRect(layer, width, height, region.bounds, 0.5)
    : intersectRects(region.bounds, { x: 0, y: 0, w: width, h: height });
  if (rect && documentSelection?.bounds) {
    const selected = selectionSourceRect(layer, width, height, documentSelection.bounds, 0.5);
    rect = selected ? intersectRects(rect, selected) : null;
  }
  if (!rect) return null;

  const needsDocumentPoint = regionIsDocumentSized || documentSelection !== null;
  const translation = needsDocumentPoint ? integerSourceToDocumentOffset(layer) : null;
  const mapPoint = needsDocumentPoint && !translation ? prepareSourceToDocumentPoint(layer) : null;
  const point = { x: 0, y: 0 };
  const bytes = new Uint8Array(rect.w * rect.h);
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let full = 0;
  const rectRight = rect.x + rect.w;
  const regionData = region.data;
  const regionWidth = region.width;
  // Document-space grids the integer-offset fast path has to stay inside.
  const docRegion = regionIsDocumentSized ? region : null;

  for (let row = 0; row < rect.h; row += 1) {
    const y = rect.y + row;
    const regionRow = y * regionWidth;
    const outRow = row * rect.w - rect.x;
    let rowHit = false;
    let colStart = rect.x;
    let colEnd = rectRight;
    let docRowRegion = 0;
    let docRowSelection = 0;
    const selectionData = documentSelection?.data;
    const selectionWidth = documentSelection?.width ?? 0;

    if (translation) {
      // Pre-clamp the columns whose document point lies inside every grid used;
      // the rest read as zero, exactly what `selectionValue` returns off-grid.
      const docY = y + translation.y;
      if (docRegion) {
        if (docY < 0 || docY >= docRegion.height) continue;
        colStart = Math.max(colStart, -translation.x);
        colEnd = Math.min(colEnd, docRegion.width - translation.x);
        docRowRegion = docY * docRegion.width + translation.x;
      }
      if (documentSelection) {
        if (docY < 0 || docY >= documentSelection.height) continue;
        colStart = Math.max(colStart, -translation.x);
        colEnd = Math.min(colEnd, selectionWidth - translation.x);
        docRowSelection = docY * selectionWidth + translation.x;
      }
      if (colStart >= colEnd) continue;
    }

    for (let x = colStart; x < colEnd; x += 1) {
      let product: number;
      if (!needsDocumentPoint) {
        product = regionData[regionRow + x] ?? 0;
      } else if (translation) {
        const regionValue = docRegion ? (regionData[docRowRegion + x] ?? 0) : (regionData[regionRow + x] ?? 0);
        if (regionValue === 0) continue;
        product = selectionData ? regionValue * (selectionData[docRowSelection + x] ?? 0) : regionValue;
      } else {
        let docX: number;
        let docY: number;
        if (mapPoint!(x + 0.5, y + 0.5, point)) {
          docX = point.x;
          docY = point.y;
        } else {
          docX = -1;
          docY = -1;
        }
        const regionValue = regionIsDocumentSized
          ? selectionValue(region, docX, docY)
          : regionData[regionRow + x] ?? 0;
        product = regionValue * selectionValue(documentSelection, docX, docY);
      }

      // The whole-layer path stored the product in a Float32Array before
      // converting it to a byte; keep that rounding step.
      const value = Math.round(Math.min(1, Math.max(0, Math.fround(product))) * 255);
      if (value === 0) continue;
      bytes[outRow + x] = value;
      if (value === 255) full += 1;
      rowHit = true;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }

    if (rowHit) {
      if (y < y0) y0 = y;
      y1 = y;
    }
  }

  if (x1 < x0 || y1 < y0) return null;
  return {
    rect,
    bytes: full === rect.w * rect.h ? null : bytes,
    dirtyRect: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 },
  };
}

/**
 * Whole-drawable RGBA coverage holding `coverage` at its place and zero elsewhere:
 * the buffer `coverageFromSelection` returns, for the paths that still upload
 * the full drawable.
 */
export function bucketFillCoverageToFullBytes(coverage: BucketFillCoverage, width: number, height: number): Uint8Array {
  const full = new Uint8Array(width * height * 4);
  for (let index = 3; index < full.length; index += 4) full[index] = 255;
  const { rect, bytes } = coverage;
  for (let row = 0; row < rect.h; row += 1) {
    let out = ((rect.y + row) * width + rect.x) * 4;
    let src = row * rect.w;
    for (let col = 0; col < rect.w; col += 1, out += 4, src += 1) {
      const value = bytes ? bytes[src]! : 255;
      full[out] = value;
      full[out + 1] = value;
      full[out + 2] = value;
    }
  }
  return full;
}

/**
 * The filled rectangle's grayscale RGBA rows, for the region composite that
 * still takes RGBA coverage.
 */
export function bucketFillCoverageToRectBytes(coverage: BucketFillCoverage): Uint8Array {
  const { rect, bytes } = coverage;
  const out = new Uint8Array(rect.w * rect.h * 4);
  for (let index = 0, src = 0; index < out.length; index += 4, src += 1) {
    const value = bytes ? bytes[src]! : 255;
    out[index] = value;
    out[index + 1] = value;
    out[index + 2] = value;
    out[index + 3] = 255;
  }
  return out;
}

/**
 * Composites a layer or mask fill through the one-byte-per-pixel selection
 * seam, with the fill opacity applied on the GPU. `color` is linear for a layer
 * and the plain grey for a mask. False when the bridge lacks the seam or refuses
 * the rectangle; the caller then takes an RGBA composite.
 */
export function applyBucketFillToDrawable(
  bridge: LayerResourceBridge | null | undefined,
  target: DrawableTarget,
  backupId: string,
  coverage: BucketFillCoverage,
  color: readonly [number, number, number, number],
  opacity: number,
): boolean {
  return bridge?.applySelectionCoverage?.(
    target.layer.id, target.kind, backupId, target.width, target.height, coverage.rect, coverage.bytes, color, false, opacity,
  ) ?? false;
}
