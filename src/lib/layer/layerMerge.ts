import type { Document } from '@/model/Document';
import { findLayerById, isDefaultBlendIf, type Layer } from '@/model/Layer';
import { layerCanBeClippingBase } from '@/model/LayerClipping';
import { layerHasLockedAncestry } from './layerTransform';

/** Merging into a layer that is already a merge keeps its name, instead of "Sky merged merged". */
export function mergedNameFor(lowerName: string): string {
  return lowerName.endsWith(' merged') ? lowerName : lowerName + ' merged';
}

export interface LayerMergeDownActionMeta {
  disabled: boolean;
  disabledReason?: string;
  label: string;
}

function quoted(value: string): string {
  return '“' + value + '”';
}

function lowerLayerForMerge(document: Document, activeLayer: Layer, activeIndex: number): Layer | null {
  return document.layers
    .slice(0, activeIndex)
    .reverse()
    .find((layer) => layer.parentId === activeLayer.parentId) ?? null;
}

/**
 * Merge Down replaces the lower layer's pixels, so a locked lower layer, or one inside a locked
 * group, refuses it; the reason names whichever is locked. A locked upper layer only moves into
 * the new layer and is removed, which Delete already allows.
 */
export function layerMergeDownLockReason(document: Pick<Document, 'layers'>, lowerLayer: Layer): string | null {
  return layerHasLockedAncestry(document, lowerLayer) ? 'Unlock ' + quoted(lockedOwnerName(document, lowerLayer)) + ' first' : null;
}

/** The layer itself when it is locked, else its nearest locked group. */
function lockedOwnerName(document: Pick<Document, 'layers'>, layer: Layer): string {
  const seen = new Set<string>();
  let current: Layer | null = layer;
  while (current && !seen.has(current.id)) {
    if (current.locked) return current.name;
    seen.add(current.id);
    current = current.parentId ? findLayerById(document.layers, current.parentId) ?? null : null;
  }
  return layer.name;
}

/**
 * Whether the merged layer can look different from what is on screen. The merge renders the pair alone over
 * transparency (`useLayerMergeActions` `mergeDown`), so anything that reads the layers under the pair, or a clip that
 * covers only one of the two, cannot survive it. Keep these conditions in step with that function's
 * `activeClipsToLower` and inherit rules.
 */
export function mergeDownMayLookDifferent(document: Document, activeLayer: Layer, lowerLayer: Layer): boolean {
  const activeClipsToLower = activeLayer.clipToBelow && !lowerLayer.clipToBelow && layerCanBeClippingBase(lowerLayer);
  const lowerDraws = lowerLayer.visible && lowerLayer.opacity > 0;
  const activeDraws = activeLayer.visible && activeLayer.opacity > 0;
  const mixesWithBackdrop = (layer: Layer) => layer.blendMode !== 'normal' || !isDefaultBlendIf(layer.blendIf);
  const above = document.layers.slice(document.layers.indexOf(activeLayer) + 1).find((layer) => layer.parentId === activeLayer.parentId);

  return (lowerLayer.type === 'adjustment' && lowerDraws)
    || (activeDraws && !activeClipsToLower && (activeLayer.type === 'adjustment'
      || (lowerDraws && (mixesWithBackdrop(activeLayer) || mixesWithBackdrop(lowerLayer)))))
    || (lowerLayer.clipToBelow && !activeLayer.clipToBelow && activeDraws)
    || Boolean(above?.clipToBelow && !activeLayer.clipToBelow && layerCanBeClippingBase(activeLayer) && lowerDraws);
}

/** Said with Undo once two layers are one. */
export function mergeDownDone(activeLayer: Layer, lowerLayer: Layer, looksDifferent: boolean): string {
  const hidden = [lowerLayer, activeLayer].filter((layer) => !layer.visible);
  const notes = [
    ...(looksDifferent ? ['The photo looks different, because they mixed with layers that were not merged.'] : []),
    ...(hidden.length === 1 ? [quoted(hidden[0]!.name) + ' was hidden and is left out.'] : hidden.length > 1 ? ['Both layers were hidden.'] : []),
  ];
  return notes.length === 0 ? 'Merged layer down' : ['Merged layer down.', ...notes].join(' ');
}

export function layerMergeDownActionMeta(document: Document | null, layer: Layer | null): LayerMergeDownActionMeta {
  const label = 'Merge Down';

  if (!document) {
    return {
      disabled: true,
      disabledReason: 'Open or create a document first',
      label,
    };
  }

  if (!layer) {
    return {
      disabled: true,
      disabledReason: 'Select a layer first',
      label,
    };
  }

  const activeIndex = document.layers.findIndex((candidate) => candidate.id === layer.id);

  if (activeIndex < 0) {
    return {
      disabled: true,
      disabledReason: 'Layer is not in the current document',
      label,
    };
  }

  if (layer.type === 'group') {
    return {
      disabled: true,
      disabledReason: 'Group layers cannot merge down directly',
      label,
    };
  }

  const lowerLayer = lowerLayerForMerge(document, layer, activeIndex);

  if (!lowerLayer) {
    return {
      disabled: true,
      disabledReason: 'No same-level layer below',
      label,
    };
  }

  if (lowerLayer.type === 'group') {
    return {
      disabled: true,
      disabledReason: 'Layer below is a group',
      label,
    };
  }

  const lockReason = layerMergeDownLockReason(document, lowerLayer);

  if (lockReason) {
    return { disabled: true, disabledReason: lockReason, label };
  }

  return {
    disabled: false,
    label,
  };
}
