import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';

import type { Compositor } from './Compositor';
import { continueMaskPastEdges } from './gl/widenedMask';

/**
 * Cuts or widens a layer and its mask to `rect`, whole pixels of `layer` as it is now. New room is empty, and the mask
 * goes on there as it is at its edge. A layer that cannot have both keeps what it had.
 */
export function regridLayer(gl: WebGL2RenderingContext, compositor: Compositor, layer: Layer, rect: RectShape): void {
  const { id } = layer;
  const own = layerSourceSize(layer);
  const kept = compositor.resources.getMask(id) ? createId('regrid-mask') : null;
  try {
    if (kept) compositor.copyMaskTexture(id, kept);
    compositor.resampleDrawableToLayer(id, 'layer', rect, rect.w, rect.h);
    if (!kept) return;
    try {
      compositor.replaceMaskTexture(kept, id);
      compositor.resampleDrawableToLayer(id, 'mask', rect, rect.w, rect.h);
      const { offset } = layer.maskProperties ?? {};
      // Past the edge of a mask that was moved on its own the layer is already hidden, and a new row of clear pixels says so.
      if (!offset?.x && !offset?.y) {
        continueMaskPastEdges(gl, compositor.resources.getTexture(kept)!, compositor.resources.getMask(id)!, -rect.x, -rect.y);
      }
    } catch (error) {
      compositor.resampleDrawableToLayer(id, 'layer', { x: -rect.x, y: -rect.y, w: own.w, h: own.h }, own.w, own.h);
      compositor.replaceMaskTexture(kept, id);
      throw error;
    }
  } finally {
    if (kept) compositor.disposeBackupResource(kept);
  }
}
