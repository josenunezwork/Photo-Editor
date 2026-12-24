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
  /** The copy of the mask as it was: null while the layer's own mask is still that one, or when it has none. */
  keptId(): string | null;
  /** Copies of the mask before and now, for a History step; null when the layer has none. Still let go by `dispose`. */
  copiesForHistory(): { readonly beforeId: string; readonly afterId: string } | null;
  /** Once a History step holds the copies. */
  release(): void;
  dispose(): void;
}

export function widenedMaskForMove(gl: WebGL2RenderingContext, compositor: Compositor, bridge: LayerResourceBridge, layer: Layer): WidenedMaskForMove {
  const { offset } = layer.maskProperties ?? {};
  // Past the edge of a mask that was moved on its own the layer is already hidden, and a new row of clear pixels says so.
  const continues = !offset || (offset.x === 0 && offset.y === 0);
  let beforeId: string | null = null;
  let afterId: string | null = null;
  // Named only once it is made: a refused copy leaves nothing under its id.
  const copy = (name: string) => {
    const id = createId(name);
    bridge.copyMask(layer.id, id);
    return id;
  };
  const release = () => { beforeId = afterId = null; };
  return {
    keep: () => {
      if (beforeId || !layer.hasMask || !compositor.resources.getMask(layer.id)) return;
      beforeId = copy('move-mask-before');
    },
    layOn: (rect) => {
      if (!beforeId) return;
      bridge.replaceMask(beforeId, layer.id);
      const narrow = compositor.resources.getTexture(beforeId);
      if (!narrow || (rect.w === narrow.width && rect.h === narrow.height)) return;
      bridge.resampleDrawable(layer.id, 'mask', rect, rect.w, rect.h);
      if (continues) continueMaskPastEdges(gl, narrow, compositor.resources.getMask(layer.id)!, -rect.x, -rect.y);
    },
    keptId: () => beforeId,
    copiesForHistory: () => (beforeId ? { beforeId, afterId: afterId = copy('move-mask-after') } : null),
    release,
    dispose: () => {
      for (const id of [beforeId, afterId]) if (id) bridge.disposeBackup(id);
      release();
    },
  };
}
