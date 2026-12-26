import { createDocument, type Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';

/**
 * A document that shows nothing but this layer's stored pixels at their own size, so that whatever reads a photo can read
 * one layer: without its place, mask, opacity, blending, filters and styles. It keeps the layer's id, which names its pixels.
 */
export function layerAlone(layer: Layer): Document {
  const { h: height, w: width } = layerSourceSize(layer);
  return createDocument({
    height,
    layers: [{
      ...layer, blendIf: undefined, blendMode: 'normal', clipToBelow: false, effects: [], hasMask: false, offset: { x: 0, y: 0 }, opacity: 1,
      parentId: null, quad: undefined, rotation: 0, size: { h: height, w: width }, styles: [], visible: true,
    }],
    name: layer.name,
    width,
  });
}
