import type { AdjustmentScope, Layer } from './Layer';

export interface OrdinaryLayerSequenceEntry {
  kind: 'layer';
  layer: Layer;
}

export interface ClippingRunSequenceEntry {
  kind: 'clipping-run';
  base: Layer;
  clipped: Layer[];
}

export type LayerSequenceEntry = OrdinaryLayerSequenceEntry | ClippingRunSequenceEntry;

/** Finds a sibling insertion boundary without splitting the active clipping run. */
export function insertionIndexAboveClippingRun(
  layers: readonly Layer[],
  activeLayerId: string | null,
  destinationParentId: string | null,
): number {
  const activeIndex = layers.findIndex((layer) => layer.id === activeLayerId);
  if (activeIndex < 0) return layers.length;
  const active = layers[activeIndex];
  if (!active || active.parentId !== destinationParentId) return activeIndex + 1;

  const siblings = layers.flatMap((layer, index) => layer.parentId === destinationParentId ? [{ layer, index }] : []);
  let runEnd = siblings.findIndex(({ index }) => index === activeIndex);
  while (siblings[runEnd + 1]?.layer.clipToBelow === true) runEnd += 1;
  const nextSibling = siblings[runEnd + 1];
  if (nextSibling) return nextSibling.index;
  if (destinationParentId === null) return layers.length;

  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  for (let index = (siblings[runEnd]?.index ?? activeIndex) + 1; index < layers.length; index += 1) {
    let parentId = layers[index]?.parentId ?? null;
    const seen = new Set<string>();
    while (parentId !== null && parentId !== destinationParentId && !seen.has(parentId)) {
      seen.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    if (parentId !== destinationParentId) return index;
  }
  return layers.length;
}

export function layerCanBeClippingBase(layer: Pick<Layer, 'type'>): boolean {
  // Adjustment layers consume an input rather than contributing independent
  // source alpha, so they cannot truthfully anchor a clipping run.
  return layer.type !== 'adjustment';
}

function previousSibling(layers: readonly Layer[], layerIndex: number): Layer | null {
  const layer = layers[layerIndex];

  if (!layer) {
    return null;
  }

  for (let index = layerIndex - 1; index >= 0; index -= 1) {
    const candidate = layers[index];

    if (candidate?.parentId === layer.parentId) {
      return candidate;
    }
  }

  return null;
}

export function clippingBaseForLayer(layers: readonly Layer[], layerId: string): Layer | null {
  const layerIndex = layers.findIndex((layer) => layer.id === layerId);
  const layer = layers[layerIndex];

  if (!layer?.clipToBelow) {
    return null;
  }

  let candidate = previousSibling(layers, layerIndex);

  while (candidate?.clipToBelow) {
    const candidateIndex = layers.indexOf(candidate);
    candidate = previousSibling(layers, candidateIndex);
  }

  return candidate && layerCanBeClippingBase(candidate) ? candidate : null;
}

/**
 * The surviving layers whose clipping base is inside `removedIds`.
 *
 * Deleting a base does not delete them. `normalizeLayerClipping` releases the
 * lowest one — its pixels stop being masked by the base's alpha and composite
 * across the whole backdrop — and re-anchors the rest to it, so the composite
 * changes without the stack changing. Resolved against the PRE-deletion array,
 * because after the deletion the base is gone and the link cannot be read.
 */
export function clippedDependentsOfRemoval(
  layers: readonly Layer[],
  removedIds: ReadonlySet<string>,
): Layer[] {
  return layers.filter((layer) => {
    if (removedIds.has(layer.id) || !layer.clipToBelow) {
      return false;
    }

    const base = clippingBaseForLayer(layers, layer.id);
    return base !== null && removedIds.has(base.id);
  });
}

export function canLayerClipToBelow(layers: readonly Layer[], layerId: string): boolean {
  const layerIndex = layers.findIndex((layer) => layer.id === layerId);
  const layer = layers[layerIndex];

  if (!layer) {
    return false;
  }

  let candidate = previousSibling(layers, layerIndex);

  while (candidate?.clipToBelow) {
    const candidateIndex = layers.indexOf(candidate);
    candidate = previousSibling(layers, candidateIndex);
  }

  return Boolean(candidate && layerCanBeClippingBase(candidate));
}

function normalizedAdjustmentScope(
  layer: Layer,
  clipToBelow: boolean,
  parentGroups: ReadonlySet<string>,
): AdjustmentScope {
  if (layer.type !== 'adjustment') {
    return 'backdrop';
  }

  if (clipToBelow) {
    return 'clipping-base';
  }

  return layer.adjustmentScope === 'group' && layer.parentId && parentGroups.has(layer.parentId)
    ? 'group'
    : 'backdrop';
}

/**
 * Canonicalizes structural clipping metadata after load and every layer-tree
 * mutation. A run is valid only when same-parent siblings below it establish a
 * raster/group base. Adjustment scope and clipping membership cannot disagree.
 */
export function normalizeLayerClipping(layers: readonly Layer[]): Layer[] {
  const parentGroups = new Set(
    layers.filter((layer) => layer.type === 'group').map((layer) => layer.id),
  );
  const siblingIndices = new Map<string | null, number[]>();

  layers.forEach((layer, index) => {
    const indices = siblingIndices.get(layer.parentId) ?? [];
    indices.push(index);
    siblingIndices.set(layer.parentId, indices);
  });

  const normalized = [...layers];

  for (const indices of siblingIndices.values()) {
    let runBaseAvailable = false;

    for (const index of indices) {
      const layer = normalized[index];

      if (!layer) {
        continue;
      }

      const clipToBelow = layer.clipToBelow === true && runBaseAvailable;
      const adjustmentScope = normalizedAdjustmentScope(layer, clipToBelow, parentGroups);

      if (layer.clipToBelow !== clipToBelow || layer.adjustmentScope !== adjustmentScope) {
        normalized[index] = { ...layer, adjustmentScope, clipToBelow };
      }

      if (!clipToBelow) {
        runBaseAvailable = layerCanBeClippingBase(layer);
      }
    }
  }

  return normalized;
}

/**
 * Sanitizes layer `parentId` links after load. A parent reference is valid only
 * when it resolves to an existing group layer and the ancestor chain is acyclic;
 * any dangling, non-group, self-referencing, or cyclic parent is reset to `null`
 * so the layer re-roots at the top level. Mirrors the export-path hierarchy guard
 * (`buildExportHierarchy`) so untrusted project files cannot smuggle a
 * self-parenting or mutually cyclic tree past import — an unguarded cycle would
 * otherwise hang synchronous parent-chain walks (`getLayerDepth`) and freeze the
 * tab on first render.
 */
export function normalizeLayerParentage(layers: readonly Layer[]): Layer[] {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));

  return layers.map((layer) => {
    if (!layer.parentId) {
      return layer;
    }

    const parent = byId.get(layer.parentId);
    const seen = new Set<string>([layer.id]);
    let cursor: Layer | undefined = parent;
    let valid = Boolean(parent && parent.type === 'group');

    while (valid && cursor?.parentId) {
      if (seen.has(cursor.id)) {
        valid = false;
        break;
      }

      seen.add(cursor.id);
      cursor = byId.get(cursor.parentId);
      valid = Boolean(cursor && cursor.type === 'group');
    }

    return valid ? layer : { ...layer, parentId: null };
  });
}

/** Groups an already-normalized sibling sequence into ordinary layers and clipping runs. */
export function buildLayerSequence(layers: readonly Layer[]): LayerSequenceEntry[] {
  const entries: LayerSequenceEntry[] = [];

  for (let index = 0; index < layers.length; index += 1) {
    const base = layers[index];

    if (!base) {
      continue;
    }

    if (base.clipToBelow || !layerCanBeClippingBase(base)) {
      entries.push({ kind: 'layer', layer: base });
      continue;
    }

    const clipped: Layer[] = [];
    let nextIndex = index + 1;

    while (layers[nextIndex]?.clipToBelow) {
      clipped.push(layers[nextIndex]);
      nextIndex += 1;
    }

    if (clipped.length === 0) {
      entries.push({ kind: 'layer', layer: base });
      continue;
    }

    entries.push({ kind: 'clipping-run', base, clipped });
    index = nextIndex - 1;
  }

  return entries;
}
