import type { Document } from './Document';
import type { Layer } from './Layer';

export interface ShapeWithWords { readonly group: Layer; readonly shape: Layer; readonly text: Layer }

/** The group a layer is in when that holds one shape and one text and nothing else: a badge, or the same made by hand. */
export function shapeWithWords(document: Pick<Document, 'layers'>, layer: Pick<Layer, 'id' | 'parentId' | 'text' | 'vector'>): ShapeWithWords | null {
  if (!layer.parentId || (!layer.text && !layer.vector)) return null;
  const inside = document.layers.filter(({ parentId }) => parentId === layer.parentId);
  const shape = inside.find(({ vector }) => vector), text = inside.find(({ text: words }) => words);
  const group = document.layers.find(({ id }) => id === layer.parentId);
  return inside.length === 2 && shape && text && group ? { group, shape, text } : null;
}

/** The group of the shape with words that `layer` is, or is one half of. */
export function wholeShapeWithWords(document: Pick<Document, 'layers'>, layer: Layer): Layer | null {
  if (layer.type !== 'group') return shapeWithWords(document, layer)?.group ?? null;
  const half = document.layers.find(({ parentId, vector }) => vector && parentId === layer.id);
  return half && shapeWithWords(document, half) ? layer : null;
}
