import { insertLayer } from '@/state/layerStateHelpers';
import { useEditorStore } from '@/state/editorStore';
import type { Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { Rgb } from '@/lib/document/canvasFrame';

/** Pixels one geometry step adds beside its own work, so one History step puts both in and takes both out. */
export interface GeometryCompanion {
  /** Adds the layer to the resized document, with its pixels already in place. */
  readonly attach: (after: Document) => Document;
  /** Safe to call whether or not the pixels are there. */
  readonly install: () => void;
  readonly remove: () => void;
  /** After a step that did not finish: takes the pixels out unless the open photo already uses them. */
  readonly discard: () => void;
}

export const CANVAS_FILL_LAYER_NAME = 'Canvas Fill';

/** Whether the lowest layer is such a fill as it was made, in this very color: it can be stretched further instead of getting another one under it. */
function isCanvasFillOf(layer: Layer | undefined, color: Rgb): layer is Layer {
  if (!layer || layer.type !== 'raster' || layer.sourceSize.w !== 1 || layer.sourceSize.h !== 1 || !layer.locked || !layer.visible || layer.parentId
    || layer.opacity !== 1 || layer.blendMode !== 'normal' || layer.rotation || layer.quad || layer.hasMask || layer.effects.length > 0 || layer.styles.length > 0 || layer.blendIf) return false;
  const pixel = useEditorStore.getState().resourceBridge?.readLayerPixels?.(layer)?.data;
  return pixel?.[3] === 255 && color.every((value, channel) => pixel[channel] === value);
}

/**
 * One colored pixel stretched under the whole canvas: History and the GPU hold 4 bytes however large the photo is.
 * Locked, because a brush stroke would recolor that one pixel, and so the whole fill.
 */
export function canvasFillCompanion(color: Rgb): GeometryCompanion {
  const pixel = Uint8Array.of(color[0], color[1], color[2], 255);
  let layer: ReturnType<typeof createRasterLayer> | null = null;
  const remove = () => { if (layer) useEditorStore.getState().resourceBridge?.disposeLayer(layer.id); };
  const install = () => {
    if (!layer) return;
    remove();
    if (useEditorStore.getState().resourceBridge?.installLayerPixelsChecked?.(layer, 1, 1, pixel) !== true) {
      throw new Error('The canvas fill could not be installed.');
    }
  };
  return {
    attach: (after) => {
      const [lowest, ...above] = after.layers;
      if (isCanvasFillOf(lowest, color)) {
        return { ...after, layers: [{ ...lowest, offset: { x: 0, y: 0 }, size: { h: after.height, w: after.width } }, ...above] };
      }
      layer = createRasterLayer({ height: after.height, locked: true, name: CANVAS_FILL_LAYER_NAME, sourceSize: { h: 1, w: 1 }, width: after.width });
      install();
      return { ...insertLayer(after, layer, 0), activeLayerId: after.activeLayerId, revision: after.revision };
    },
    discard: () => {
      if (!useEditorStore.getState().document?.layers.some((entry) => entry.id === layer?.id)) remove();
    },
    install,
    remove,
  };
}

