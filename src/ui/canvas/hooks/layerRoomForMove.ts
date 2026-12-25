import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { canvasInLayerPixels, layerOnPixelRect, unionRect } from '@/lib/layer/layerOnPixelRect';
import { updateLayer, type Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';

// A placed picture has only its own pixels, so a selection dragged out of it needs a wider layer to land in.

export type LayerRoom =
  /** The layer already reaches every edge of the canvas. */
  | 'covers'
  /** There is no room to give: a softened mask that was moved on its own, or a layer that would grow past what the photo or the graphics card holds. */
  | 'refused'
  | { readonly rect: RectShape; readonly layer: Layer; readonly document: Document };

/** The layer widened to the whole canvas while its pixels are dragged. `rect` is in its present pixels and holds all of them. */
export function layerRoomForMove(document: Document, layer: Layer, maxTextureSize: number): LayerRoom {
  const source = layerSourceSize(layer);
  const own: RectShape = { x: 0, y: 0, w: source.w, h: source.h };
  const canvas = canvasInLayerPixels(layer, document);
  if (!canvas) return 'refused';
  const rect = unionRect(own, canvas);
  if (rect.w === own.w && rect.h === own.h) return 'covers';
  const widened = widenedLayer(document, layer, layer, rect, maxTextureSize);
  return widened ? { rect, layer: widened, document: updateLayer(document, layer.id, () => widened) } : 'refused';
}

/** `held` on `rect`, or null when the photo or the graphics card has no room for it. `document` holds the layer as `layer`. */
export function widenedLayer(document: Document, layer: Layer, held: Layer, rect: RectShape, maxTextureSize: number): Layer | null {
  const own = layerSourceSize(layer);
  const { offset, feather } = layer.maskProperties ?? {};
  // Its soft edge stops at the end of the mask itself, and a longer mask would move that end.
  const softMovedMask = layer.hasMask && Boolean(feather) && Boolean(offset?.x || offset?.y);
  if (softMovedMask || rect.w > maxTextureSize || rect.h > maxTextureSize
    || rect.w * rect.h > 4 * Math.max(document.width * document.height, own.w * own.h)) return null;
  const widened = layerOnPixelRect(held, rect);
  return admitDocumentByteGrowth({
    beforeDocument: document, afterDocument: updateLayer(document, layer.id, () => widened), historyBytes: 0,
  }).admitted ? widened : null;
}
