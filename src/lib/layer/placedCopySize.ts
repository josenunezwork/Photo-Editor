import type { Layer } from '@/model/Layer';

import { quadCorners } from './layerQuad';

/**
 * The size a layer's pixels take up in the document, where that is smaller than the pixels themselves on either
 * axis; null when every pixel is drawn at its own size or larger. A perspective quad counts by its longest edges.
 */
export function placedCopySize(layer: Pick<Layer, 'size' | 'quad'>, width: number, height: number): { readonly width: number; readonly height: number } | null {
  const corners = quadCorners(layer);
  let placedWidth = layer.size.w, placedHeight = layer.size.h;
  if (corners) {
    const length = (from: number, to: number) => Math.hypot(corners[to]!.x - corners[from]!.x, corners[to]!.y - corners[from]!.y);
    placedWidth = Math.max(length(0, 1), length(3, 2));
    placedHeight = Math.max(length(1, 2), length(0, 3));
  }
  if (!(placedWidth > 0) || !(placedHeight > 0)) return null;
  const copyWidth = Math.min(width, Math.max(1, Math.round(placedWidth)));
  const copyHeight = Math.min(height, Math.max(1, Math.round(placedHeight)));
  return copyWidth < width || copyHeight < height ? { width: copyWidth, height: copyHeight } : null;
}
