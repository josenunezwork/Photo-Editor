import type { Compositor } from '@/engine/Compositor';
import { continueMaskPastEdges } from '@/engine/gl/widenedMask';
import { createId, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

/** The mask of a layer whose pixels are being moved: it is always as large as the layer. */
export interface WidenedMaskForMove {
  /** Before the layer first changes its size, which drops its mask. */
  keep(): void;
  /** After each new size: the mask on `rect`, counted in the pixels the layer had before the move. */
  layOn(rect: RectShape): void;
  /** The mask as it was. */
  putBack(): void;
  /** Hands the mask before and the mask now to a History step; null when the layer has none. */
  handOver(): { readonly beforeId: string; readonly afterId: string } | null;
  dispose(): void;
}

export function widenedMaskForMove(gl: WebGL2RenderingContext, compositor: Compositor, bridge: LayerResourceBridge, layer: Layer): WidenedMaskForMove {
  const { offset } = layer.maskProperties ?? {};
  // Past the edge of a mask that was moved on its own the layer is already hidden, and a new row of clear pixels says so.
  const continues = !offset || (offset.x === 0 && offset.y === 0);
  let beforeId: string | null = null;
  const putBack = () => { if (beforeId) bridge.replaceMask(beforeId, layer.id); };
  return {
    keep: () => {
      if (beforeId || !layer.hasMask || !compositor.resources.getMask(layer.id)) return;
      beforeId = createId('move-mask-before');
      bridge.copyMask(layer.id, beforeId);
    },
    layOn: (rect) => {
      putBack();
      const narrow = beforeId && compositor.resources.getTexture(beforeId);
      if (!narrow || (rect.w === narrow.width && rect.h === narrow.height)) return;
      bridge.resampleDrawable(layer.id, 'mask', rect, rect.w, rect.h);
      if (continues) continueMaskPastEdges(gl, narrow, compositor.resources.getMask(layer.id)!, -rect.x, -rect.y);
    },
    putBack,
    handOver: () => {
      if (!beforeId) return null;
      const afterId = createId('move-mask-after');
      bridge.copyMask(layer.id, afterId);
      const ids = { beforeId, afterId };
      beforeId = null;
      return ids;
    },
    dispose: () => {
      if (beforeId) bridge.disposeBackup(beforeId);
      beforeId = null;
    },
  };
}
