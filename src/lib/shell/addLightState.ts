import { create } from 'zustand';

import { locksOn } from '@/lib/layer/layerLocks';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

interface AddLightDialogState {
  readonly asked: boolean;
  readonly open: boolean;
  /** The light asked for in Layers. Without one, `lightToEdit` finds the light, or a new one is made. */
  readonly editGroupId: string | null;
}

export const useAddLightDialog = create<AddLightDialogState>(() => ({
  asked: false,
  open: false,
  editGroupId: null,
}));

export function openAddLight(editGroupId: string | null = null): void {
  useAddLightDialog.setState({ asked: true, open: true, editGroupId });
}

export function closeAddLight(): void {
  useAddLightDialog.setState({ open: false, editGroupId: null });
}

/** Walks `layerId` and its ancestors to find an editable Add Light group, if any. */
export function findAddedLightGroup(
  document: Pick<Document, 'layers'> | null | undefined,
  layerId: string | null | undefined,
): Layer | null {
  if (!document || !layerId) return null;
  let current = findLayerById(document.layers, layerId);
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (current.type === 'group' && current.addedLight) return current;
    current = current.parentId ? findLayerById(document.layers, current.parentId) : undefined;
  }
  return null;
}

/** True for a light's own layer, known by its two adjustments and its mask. Any other layer in the group is the person's. */
export function isReplacedAddedLightChild(layer: Pick<Layer, 'effects' | 'hasMask' | 'parentId' | 'type'>, groupId: string): boolean {
  return layer.parentId === groupId && layer.type === 'adjustment' && layer.hasMask
    && layer.effects[0]?.type === 'vibrance' && layer.effects[1]?.type === 'curves';
}

/**
 * The light that Add Light opens again: the one chosen in Layers, or else the one right over the picture, under any words,
 * shapes and adjustments. None when a photo lies over it, because that photo wants a light of its own.
 */
export function lightToEdit(document: Pick<Document, 'activeLayerId' | 'layers'>): Layer | null {
  const chosen = findAddedLightGroup(document, document.activeLayerId);
  if (chosen) return chosen;
  const top = document.layers.filter((layer) => layer.parentId === null && layer.visible
    && layer.type !== 'adjustment' && !layer.text && !layer.vector).at(-1);
  return top?.addedLight && !addedLightEditRefusalReason(document, top) ? top : null;
}

/** Every locked layer that blocks editing an existing Add Light group (the group, its ancestors, or a locked lamp child). */
export function addedLightEditLocks(document: Pick<Document, 'layers'>, group: Layer): Layer[] {
  const seen = new Set<string>();
  const locks: Layer[] = [];
  for (const locked of locksOn(document, group)) {
    if (!seen.has(locked.id)) {
      seen.add(locked.id);
      locks.push(locked);
    }
  }
  for (const candidate of document.layers) {
    if (candidate.locked && isReplacedAddedLightChild(candidate, group.id) && !seen.has(candidate.id)) {
      seen.add(candidate.id);
      locks.push(candidate);
    }
  }
  return locks;
}

/** Nearest hidden ancestor group hiding `group`, or null if all ancestors are visible (even if `group` itself is hidden). */
export function addedLightHiddenAncestor(document: Pick<Document, 'layers'>, group: Layer): Layer | null {
  const visited = new Set<string>([group.id]);
  let current = group.parentId ? findLayerById(document.layers, group.parentId) : undefined;
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (!current.visible) return current;
    current = current.parentId ? findLayerById(document.layers, current.parentId) : undefined;
  }
  return null;
}

/** Plain-language reason an Add Light group cannot be edited right now, or undefined when editable. */
export function addedLightEditRefusalReason(document: Pick<Document, 'layers'>, group: Layer): string | undefined {
  const [nearestLock] = addedLightEditLocks(document, group);
  if (nearestLock) {
    if (nearestLock.id === group.id) return `“${group.name}” is locked.`;
    if (locksOn(document, group).some((entry) => entry.id === nearestLock.id)) {
      return `“${group.name}” is in a locked group, “${nearestLock.name}”.`;
    }
    return `“${group.name}” holds a locked layer, “${nearestLock.name}”.`;
  }
  const hiddenAncestor = addedLightHiddenAncestor(document, group);
  if (hiddenAncestor) {
    return `Show “${hiddenAncestor.name}” to edit “${group.name}”.`;
  }
  return undefined;
}
