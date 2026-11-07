import { isDeepStrictEqual } from 'node:util';
import type { Layer } from '@/model/Layer';

/** Import remaps layer identities; content comparisons preserve every other field and array order. */
export function remapLayers(layers: Layer[], reference: Layer[]): Layer[] {
  const ids = new Map(layers.map((layer, i) => [layer.id, reference[i]?.id]));
  return layers.map(layer => ({ ...layer, id: ids.get(layer.id) ?? layer.id,
    ...(layer.parentId ? { parentId: ids.get(layer.parentId) ?? layer.parentId } : {}) }));
}
export function equalLayers(actual: Layer[], expected: Layer[]): boolean {
  return actual.length === expected.length && isDeepStrictEqual(remapLayers(actual, expected), expected);
}
