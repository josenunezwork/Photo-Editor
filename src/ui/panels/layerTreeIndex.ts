import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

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
  /**
   * Name of the nearest ancestor group the compositor refuses to draw, for the
   * layers that have one.
   *
   * `Compositor` skips a group entry whole when the group is hidden or sits at
   * zero opacity, so none of its descendants reach the canvas however their own
   * eyes are set. The panel models visibility strictly per row, so a child of a
   * hidden group showed an open eye and a Hide tooltip for pixels nothing could
   * see. The ancestor walk that builds `depthById` already climbs this chain,
   * so the answer costs no extra pass.
   */
  readonly blockingAncestorNameById: ReadonlyMap<string, string>;
  /** Name of the nearest locked group a layer is in: that lock holds the layer too. */
  readonly lockingAncestorNameById: ReadonlyMap<string, string>;
}

export const EMPTY_LAYER_TREE_ROW_INDEX: LayerTreeRowIndex = {
  depthById: new Map<string, number>(),
  childCountById: new Map<string, number>(),
  blockingAncestorNameById: new Map<string, string>(),
  lockingAncestorNameById: new Map<string, string>(),
};

/** Matches the compositor's group-entry skip: `!layer.visible || layer.opacity <= 0`. */
function groupBlocksItsChildren(layer: Layer): boolean {
  return layer.type === 'group' && (!layer.visible || layer.opacity <= 0);
}

export function layerTreeRowIndex(document: Document | null): LayerTreeRowIndex {
  if (!document) {
    return EMPTY_LAYER_TREE_ROW_INDEX;
  }

  const parentById = new Map<string, string | null>();
  const layerById = new Map<string, Layer>();
  const childCountById = new Map<string, number>();

  for (const layer of document.layers) {
    parentById.set(layer.id, layer.parentId ?? null);
    layerById.set(layer.id, layer);
  }

  for (const layer of document.layers) {
    const parentId = layer.parentId ?? null;

    if (parentId !== null) {
      childCountById.set(parentId, (childCountById.get(parentId) ?? 0) + 1);
    }
  }

  const depthById = new Map<string, number>();
  const blockingAncestorNameById = new Map<string, string>();
  const lockingAncestorNameById = new Map<string, string>();

  for (const layer of document.layers) {
    let depth = 0;
    let blockingName: string | null = null;
    let parentId = layer.parentId ?? null;
    const seen = new Set<string>([layer.id]);

    while (parentId !== null) {
      if (seen.has(parentId) || !parentById.has(parentId)) {
        break;
      }

      seen.add(parentId);
      depth += 1;

      const parent = layerById.get(parentId);

      if (blockingName === null && parent && groupBlocksItsChildren(parent)) {
        blockingName = parent.name;
      }
      if (parent?.locked && !lockingAncestorNameById.has(layer.id)) lockingAncestorNameById.set(layer.id, parent.name);

      parentId = parentById.get(parentId) ?? null;
    }

    depthById.set(layer.id, depth);

    if (blockingName !== null) {
      blockingAncestorNameById.set(layer.id, blockingName);
    }
  }

  return { blockingAncestorNameById, childCountById, depthById, lockingAncestorNameById };
}

export function layerRowDepth(index: LayerTreeRowIndex, layerId: string): number {
  return index.depthById.get(layerId) ?? 0;
}

export function layerRowChildCount(index: LayerTreeRowIndex, layerId: string): number {
  return index.childCountById.get(layerId) ?? 0;
}

/** Name of the nearest ancestor group keeping this layer off the canvas, or `null`. */
export function layerRowBlockingAncestorName(index: LayerTreeRowIndex, layerId: string): string | null {
  return index.blockingAncestorNameById.get(layerId) ?? null;
}

/** Name of the nearest locked group this layer is in, or `null`. */
export function layerRowLockingAncestorName(index: LayerTreeRowIndex, layerId: string): string | null {
  return index.lockingAncestorNameById.get(layerId) ?? null;
}

/**
 * The row whose edge shows where a drop lands. Below an open group is below everything in it: a line under the
 * group's own row would promise a place inside the group.
 */
export function layerDropLineRowId(
  rows: readonly { readonly id: string }[],
  index: LayerTreeRowIndex,
  targetId: string,
  position: 'above' | 'below' | 'inside',
): string {
  if (position !== 'below') return targetId;
  const depth = layerRowDepth(index, targetId);
  let last = rows.findIndex((row) => row.id === targetId);
  while (last >= 0 && last + 1 < rows.length && layerRowDepth(index, rows[last + 1]!.id) > depth) last += 1;
  return rows[last]?.id ?? targetId;
}
