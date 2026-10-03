import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { MASK_REUSE_COPY as COPY } from './maskReuseCopy';

export interface MaskReuseDestination {
  readonly id: string;
  readonly path: string;
  readonly reason: string | null;
}

/** Complete paths use sibling ordinals so duplicate names stay distinguishable. */
export function maskReuseDestinations(document: Document, sourceId: string): MaskReuseDestination[] {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const siblings = new Map<string | null, Layer[]>();
  for (const layer of document.layers) {
    const group = siblings.get(layer.parentId) ?? [];
    group.push(layer);
    siblings.set(layer.parentId, group);
  }
  const ordinals = new Map<string, number>();
  for (const group of siblings.values()) group.forEach((layer, index) => ordinals.set(layer.id, group.length - index));
  return [...document.layers].reverse().map((layer) => {
    const parts: string[] = [], seen = new Set<string>();
    let cursor: Layer | undefined = layer;
    let locked = false;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      locked ||= cursor.locked;
      parts.unshift(COPY.pathPart(cursor.name, ordinals.get(cursor.id) ?? 1));
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return { id: layer.id, path: COPY.path(parts), reason: layer.id === sourceId ? COPY.sourceUnavailable
      : layer.hasMask ? COPY.hasMask : locked ? COPY.locked : null };
  });
}
