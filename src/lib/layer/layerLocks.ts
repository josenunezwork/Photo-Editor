import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

import { layerIsInside } from './layerTransform';

type Layers = Pick<Document, 'layers'>;

/** The locked ones among a layer and the groups it is in, nearest first. Unlocking them all frees the layer. */
export function locksOn(document: Layers, layer: Layer): Layer[] {
  const locks: Layer[] = [];
  const seen = new Set<string>();
  let at: Layer | undefined = layer;
  while (at && !seen.has(at.id)) {
    seen.add(at.id);
    if (at.locked) locks.push(at);
    at = findLayerById(document.layers, at.parentId);
  }
  return locks;
}

/** What stops a layer from moving: the same, and every locked layer a group holds. */
export function locksOnMove(document: Layers, layer: Layer): Layer[] {
  const held = layer.type === 'group' ? document.layers.filter((other) => other.locked && layerIsInside(document, other, layer.id)) : [];
  return [...locksOn(document, layer), ...held];
}
