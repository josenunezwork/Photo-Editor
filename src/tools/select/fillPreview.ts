import { documentToSourcePoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';
import { createReducedPreviewSelection, getReducedSelectionPreviewGrid } from '@/model/selectionBlockSummary';

/**
 * Narrows a matched area to what Bucket Fill would paint: inside the selection
 * and, when the match came from all layers, inside the layer that takes the
 * paint. Works on the preview's own reduced grid, so it costs the size of the
 * outline and not of the photo. Presentation only, like the preview it narrows.
 */
export function clipFillPreview(
  preview: Selection,
  selection: Selection | null,
  layer: { readonly geometry: RasterLayerGeometry; readonly width: number; readonly height: number } | null,
): Selection {
  if (!preview.bounds || (!selection && !layer)) return preview;
  const grid = getReducedSelectionPreviewGrid(preview)
    ?? { gridWidth: preview.width, gridHeight: preview.height, data: preview.data, bounds: preview.bounds };
  const { gridWidth, gridHeight } = grid;
  const data = new Float32Array(gridWidth * gridHeight);
  let x0 = gridWidth, y0 = gridHeight, x1 = -1, y1 = -1;
  const from = grid.bounds;
  if (from && !(selection && !selection.bounds)) {
    for (let gy = from.y; gy < from.y + from.h; gy += 1) {
      const y = (gy + 0.5) * preview.height / gridHeight;
      for (let gx = from.x; gx < from.x + from.w; gx += 1) {
        let value = grid.data[gy * gridWidth + gx] ?? 0;
        if (value <= 0) continue;
        const x = (gx + 0.5) * preview.width / gridWidth;
        if (selection) value *= selection.data[Math.floor(y) * selection.width + Math.floor(x)] ?? 0;
        if (value <= 0) continue;
        if (layer) {
          const point = documentToSourcePoint(layer.geometry, { x, y });
          if (point.x < 0 || point.y < 0 || point.x >= layer.width || point.y >= layer.height) continue;
        }
        data[gy * gridWidth + gx] = value;
        if (gx < x0) x0 = gx;
        if (gx > x1) x1 = gx;
        if (gy < y0) y0 = gy;
        if (gy > y1) y1 = gy;
      }
    }
  }
  return createReducedPreviewSelection(preview.width, preview.height, {
    gridWidth,
    gridHeight,
    data,
    bounds: x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 },
  });
}
