/** Layers of a Photoshop file that are something else than pixels, and which of them come in at all. */
import type { Layer as PsdLayer } from 'ag-psd';

import { plainFillColor } from './photoshopFillLayer';

export function photoshopSpecialLayerKind(layer: PsdLayer): 'adjustment' | 'smart-object' | 'vector' | null {
  if (layer.adjustment) {
    return 'adjustment';
  }

  if (layer.placedLayer) {
    return 'smart-object';
  }

  if (layer.vectorMask || layer.vectorFill) {
    return 'vector';
  }

  return null;
}

/** Neither pixels nor anything to paint: such a layer does not come in. */
export function isLeftOut(source: PsdLayer): boolean {
  const hasLayerBounds = (source.right ?? 0) > (source.left ?? 0) && (source.bottom ?? 0) > (source.top ?? 0);
  return photoshopSpecialLayerKind(source) !== null && !source.text && !hasLayerBounds && !plainFillColor(source);
}

/** Whether the first layer below that is not clipped itself comes in as pixels or a group. */
export function hasClippingBase(siblings: readonly PsdLayer[], index: number): boolean {
  let at = index - 1;
  while (siblings[at]?.clipping === true) at -= 1;
  const base = siblings[at];
  return base !== undefined && (Array.isArray(base.children) || (!base.adjustment && !isLeftOut(base)));
}
