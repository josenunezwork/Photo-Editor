import { sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';

interface LayerMask { readonly width: number; readonly height: number; readonly data: Float32Array }

/**
 * The mask of a group or adjustment at the size of its canvas; the same object when it fits. Make Shop-Ready once cut
 * the canvas and left the masks of hidden layers uncut, and files were saved like that. Such a mask lay on the photo that
 * filled the old canvas, so it goes where that photo lies now. Without that photo it is stretched over the canvas.
 */
export function fitCanvasMask(layer: Layer, mask: LayerMask, { layers }: Pick<Document, 'layers'>): LayerMask {
  const size = layerSourceSize(layer), sourceSize = { w: mask.width, h: mask.height };
  const fits = (to: Layer) => { const { w, h } = layerSourceSize(to); return w === sourceSize.w && h === sourceSize.h; };
  if (layer.type === 'raster' || fits(layer)) return mask;
  const photo = layers.find((other) => other.type === 'raster' && fits(other)) ?? { offset: { x: 0, y: 0 }, rotation: 0, size, sourceSize };
  return sourceSelectionToDocument(createSelectionFromNormalizedMask(mask.width, mask.height, mask.data), photo, { width: size.w, height: size.h });
}
