import { integerSourceToDocumentOffset, prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { RectShape, Selection } from '@/model/Selection';

import { intersectRects, selectionSourceRect, selectionValue, type DrawableTarget } from './coverage';

export interface BucketFillCoverage {
  /** Source-pixel rectangle that `bytes` covers; every pixel outside it has zero coverage. */
  readonly rect: RectShape;
  /** Grayscale RGBA rows of `rect` in the `coverageToTextureBytes` encoding. */
  readonly bytes: Uint8Array;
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
  const bytes = new Uint8Array(rect.w * rect.h * 4);
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;

  for (let row = 0; row < rect.h; row += 1) {
    const y = rect.y + row;
    const regionRow = y * region.width;
    let out = row * rect.w * 4;
    let rowHit = false;

    for (let x = rect.x; x < rect.x + rect.w; x += 1, out += 4) {
      let product: number;
      if (!needsDocumentPoint) {
        product = region.data[regionRow + x] ?? 0;
      } else {
        let docX: number;
        let docY: number;
        if (translation) {
          docX = x + translation.x;
          docY = y + translation.y;
        } else if (mapPoint!(x + 0.5, y + 0.5, point)) {
          docX = point.x;
          docY = point.y;
        } else {
          docX = -1;
          docY = -1;
        }
        const regionValue = regionIsDocumentSized
          ? selectionValue(region, docX, docY)
          : region.data[regionRow + x] ?? 0;
        product = regionValue * selectionValue(documentSelection, docX, docY);
      }

      // The whole-layer path stored the product in a Float32Array before
      // converting it to a byte; keep that rounding step.
      const value = Math.round(Math.min(1, Math.max(0, Math.fround(product))) * 255);
      bytes[out] = value;
      bytes[out + 1] = value;
      bytes[out + 2] = value;
      bytes[out + 3] = 255;
      if (value > 0) {
        rowHit = true;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }

    if (rowHit) {
      if (y < y0) y0 = y;
      y1 = y;
    }
  }

  return x1 < x0 || y1 < y0
    ? null
    : { rect, bytes, dirtyRect: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } };
}

/**
 * Whole-drawable coverage holding `coverage` at its place and zero elsewhere:
 * the buffer `coverageFromSelection` returns, for the paths that still upload
 * the full drawable.
 */
export function bucketFillCoverageToFullBytes(coverage: BucketFillCoverage, width: number, height: number): Uint8Array {
  const full = new Uint8Array(width * height * 4);
  for (let index = 3; index < full.length; index += 4) full[index] = 255;
  const { rect, bytes } = coverage;
  for (let row = 0; row < rect.h; row += 1) {
    full.set(bytes.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((rect.y + row) * width + rect.x) * 4);
  }
  return full;
}
