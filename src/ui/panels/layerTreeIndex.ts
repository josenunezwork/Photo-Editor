import type { Document } from '@/model/Document';

/**
 * Per-document lookup tables for the two things every layer row needs.
 *
 * `getLayerDepth` re-scans `document.layers` once per ancestor and
 * `getLayerChildren` filters the whole stack, so calling them inside `LayerRow`
 * made a LayersPanel render O(n²) in the layer count. Building the maps once
 * per document keeps the row lookups O(1).
 *
 * The depth walk is a deliberate, semantics-preserving port of
 * `getLayerDepth`: it counts only ancestors that are actually present in the
 * stack, and it stops at the first repeat, so a self-referencing or mutually
 * cyclic `parentId` from an untrusted project file still cannot spin.
 */
export interface LayerTreeRowIndex {
  /** Nesting depth (0 for a root layer), matching `getLayerDepth`. */
  readonly depthById: ReadonlyMap<string, number>;
  /** Direct child count, matching `getLayerChildren(document, id).length`. */
  readonly childCountById: ReadonlyMap<string, number>;
}

export const EMPTY_LAYER_TREE_ROW_INDEX: LayerTreeRowIndex = {
  depthById: new Map<string, number>(),
  childCountById: new Map<string, number>(),
};

export function layerTreeRowIndex(document: Document | null): LayerTreeRowIndex {
  if (!document) {
    return EMPTY_LAYER_TREE_ROW_INDEX;
  }

  const parentById = new Map<string, string | null>();
  const childCountById = new Map<string, number>();

  for (const layer of document.layers) {
    parentById.set(layer.id, layer.parentId ?? null);
  }

  for (const layer of document.layers) {
    const parentId = layer.parentId ?? null;

    if (parentId !== null) {
      childCountById.set(parentId, (childCountById.get(parentId) ?? 0) + 1);
    }
  }

  const depthById = new Map<string, number>();

  for (const layer of document.layers) {
    let depth = 0;
    let parentId = layer.parentId ?? null;
    const seen = new Set<string>([layer.id]);

    while (parentId !== null) {
      if (seen.has(parentId) || !parentById.has(parentId)) {
        break;
      }

      seen.add(parentId);
      depth += 1;
      parentId = parentById.get(parentId) ?? null;
    }

    depthById.set(layer.id, depth);
  }

  return { childCountById, depthById };
}

export function layerRowDepth(index: LayerTreeRowIndex, layerId: string): number {
  return index.depthById.get(layerId) ?? 0;
}

export function layerRowChildCount(index: LayerTreeRowIndex, layerId: string): number {
  return index.childCountById.get(layerId) ?? 0;
}
