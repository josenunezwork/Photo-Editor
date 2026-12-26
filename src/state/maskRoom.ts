import { layerFrameShift, growShapeLayer, widenedToPhoto, type ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import { updateLayer, type Document } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer, type TextContent } from '@/model/Layer';

import type { Command } from './history';
import type { LayerResourceBridge } from './layerResourceBridge';
import { canGrowVectorLayer } from './vectorTileChange';

interface MaskRoomPorts {
  getDocument: () => Document | null;
  getBridge: () => LayerResourceBridge | null;
  /** Whether there is memory for the wider layer. Without it the mask keeps its size, and the edit is made all the same. */
  admitted: (before: Document, after: Document) => boolean;
}

/** Moves a layer's pixels and mask from the box of `from` to the box of `to`; false when they are the same box. */
function regrid(bridge: LayerResourceBridge | null, from: Layer, to: Layer): boolean {
  const { x, y } = layerFrameShift(to, from), { w, h } = layerSourceSize(to), was = layerSourceSize(from);
  if (x === 0 && y === 0 && w === was.w && h === was.h) return false;
  bridge?.regridLayer?.(from, { x, y, w, h });
  return true;
}

/**
 * A shape's layer may end where the shape does while its blur goes on. A mask is as large as its layer, so a masked layer
 * is given room for all that its effects reach, both when the mask is added and when an effect comes to reach further.
 * Words get the photo's area with their mask: they keep the layer they have from then on, and would be cut off at its edge.
 */
export function createMaskRoom({ getDocument, getBridge, admitted }: MaskRoomPorts) {
  const roomForWords = (document: Document, layer: Layer, text: TextContent, maxTextureSize: number): ShapeLayerGrowth | null => {
    const wide = widenedToPhoto(document, layer, maxTextureSize);
    if (!wide) return null;
    const { rect } = wide;
    const roomy: Layer = { ...wide.layer, text: { ...text, x: text.x - rect.x, y: text.y - rect.y } };
    return admitted(document, updateLayer(document, layer.id, () => ({ ...roomy, hasMask: true }))) ? { layer: roomy, rect } : null;
  };

  const roomForMask = (document: Document, layer: Layer): ShapeLayerGrowth | null => {
    const bridge = getBridge();
    const { w, h } = layerSourceSize(layer);
    if (!bridge?.effectReach || !canGrowVectorLayer(bridge) || (w >= document.width && h >= document.height)) return null;
    if (layer.text) return roomForWords(document, layer, layer.text, bridge.maxTextureSize ?? Infinity);
    if (!layer.vector) return null;
    const reach = bridge.effectReach(layer.effects, document);
    return reach > 0 ? growShapeLayer(layer, layer.vector, document, bridge.maxTextureSize ?? Infinity, reach) : null;
  };

  /** Moves pixels from the boxes layers have now to those in `target`, for the masked layers whose effects differ in `from`. */
  const move = (from: Document, target: Document): () => void => {
    const bridge = getBridge(), now = getDocument();
    const moved = target.layers.flatMap((to) => {
      const other = to.vector && to.hasMask ? findLayerById(from.layers, to.id) : undefined;
      const own = other?.hasMask && other.effects !== to.effects ? findLayerById(now?.layers, to.id) : undefined;
      return own && regrid(bridge, own, to) ? [{ own, to }] : [];
    });
    return () => { for (const { own, to } of moved) regrid(bridge, to, own); };
  };

  return {
    roomForMask,

    /** `after` with room for the masks of layers whose effects it changes. */
    give(before: Document, after: Document): Document {
      const layers = after.layers.map((layer) => {
        if (!layer.vector || !layer.hasMask) return layer;
        const was = findLayerById(before.layers, layer.id);
        // A mask moved on its own hides all past its edge: it needs no room, and with it a feather or blur would look different.
        const { offset } = layer.maskProperties ?? {};
        if (offset?.x || offset?.y) return layer;
        // An effect kept to an area names it in the layer's own pixels.
        if (!was?.hasMask || was.effects === layer.effects || was.vector !== layer.vector || layer.effects.some((effect) => effect.area)) return layer;
        return roomForMask(after, layer)?.layer ?? layer;
      });
      const roomy = layers.some((layer, index) => layer !== after.layers[index]) ? { ...after, layers } : after;
      return roomy === after || admitted(before, roomy) ? roomy : after;
    },

    /** Moves the pixels to the boxes of `after`, and returns the way back. */
    redo: (before: Document, after: Document) => move(before, after),
    undo: (before: Document, after: Document) => move(after, before),

    /** Lets Undo and Redo of `command` move the pixels with the document. */
    follow(command: Command, undoDocument: Document, after: Document): Command {
      const moving = (from: Document, target: Document, publish: () => void) => () => {
        const back = move(from, target);
        try { publish(); } catch (error) { back(); throw error; }
      };
      command.do = moving(undoDocument, after, command.do);
      command.undo = moving(after, undoDocument, command.undo);
      return command;
    },
  };
}
