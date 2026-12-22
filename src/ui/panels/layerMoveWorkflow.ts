import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import type { LayerDropPosition } from '@/model/EditorValueTypes';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import {
  normalizeSelectedLayerIds,
  operationLayerIdsForRequestedLayer,
  reorderLayerSet,
} from '@/state/layerStateHelpers';
import { LAYER_DRAG_COPY } from './layerDragCopy';
import { LAYER_MOVE_COPY, layerMoveDestinationPath, layerMovePathPart } from './layerMoveCopy';

type LayerMoveContext = Pick<ReturnType<typeof useEditorStore.getState>,
  'document' | 'documentReplacementEpoch' | 'activeLayerId' | 'activeEditTarget' | 'selectedLayerIds'>;
type LayerMoveNoticeContext = LayerMoveContext & Pick<ReturnType<typeof useEditorStore.getState>, 'history'>;

/** A result sentence belongs only to the exact post-action context and History object. */
export interface LayerMoveNoticeWitness extends LayerMoveNoticeContext {
  readonly revision: number | undefined;
}

export function captureLayerMoveNoticeWitness(state: LayerMoveNoticeContext): LayerMoveNoticeWitness {
  return {
    document: state.document,
    revision: state.document?.revision,
    documentReplacementEpoch: state.documentReplacementEpoch,
    history: state.history,
    activeLayerId: state.activeLayerId,
    activeEditTarget: state.activeEditTarget ? { ...state.activeEditTarget } : null,
    selectedLayerIds: [...state.selectedLayerIds],
  };
}

export function layerMoveNoticeIsCurrent(witness: LayerMoveNoticeWitness, state: LayerMoveNoticeContext): boolean {
  return state.document === witness.document && state.document?.revision === witness.revision
    && state.documentReplacementEpoch === witness.documentReplacementEpoch && state.history === witness.history
    && state.activeLayerId === witness.activeLayerId
    && state.activeEditTarget?.kind === witness.activeEditTarget?.kind
    && state.activeEditTarget?.layerId === witness.activeEditTarget?.layerId
    && sameIds(state.selectedLayerIds, witness.selectedLayerIds);
}

/** One reviewed stack owns admission; the panel observer retires it permanently on departure. */
export interface LayerMoveOwner {
  readonly document: Document;
  readonly revision: number;
  readonly documentReplacementEpoch: number;
  readonly activeLayerId: string;
  readonly activeEditTarget: LayerMoveContext['activeEditTarget'];
  readonly selectedLayerIds: readonly string[];
}

export interface LayerMoveDestination {
  readonly id: string;
  readonly path: string;
  readonly group: boolean;
  readonly moving: boolean;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function captureLayerMoveOwner(): LayerMoveOwner | null {
  const state = useEditorStore.getState();
  if (!state.document || !state.activeLayerId
    || !state.document.layers.some((layer) => layer.id === state.activeLayerId)) return null;
  return {
    document: state.document,
    revision: state.document.revision,
    documentReplacementEpoch: state.documentReplacementEpoch,
    activeLayerId: state.activeLayerId,
    activeEditTarget: state.activeEditTarget ? { ...state.activeEditTarget } : null,
    selectedLayerIds: [...state.selectedLayerIds],
  };
}

export function layerMoveOwnerIsCurrent(owner: LayerMoveOwner, state: LayerMoveContext): boolean {
  return state.document === owner.document && state.document.revision === owner.revision
    && state.documentReplacementEpoch === owner.documentReplacementEpoch
    && state.activeLayerId === owner.activeLayerId
    && state.activeEditTarget?.kind === owner.activeEditTarget?.kind
    && state.activeEditTarget?.layerId === owner.activeEditTarget?.layerId
    && sameIds(state.selectedLayerIds, owner.selectedLayerIds);
}

/** Path browsing includes collapsed descendants without changing the native tree or projecting moves. */
export function layerMoveDestinations(owner: LayerMoveOwner): LayerMoveDestination[] {
  const { document } = owner;
  const movingIds = operationLayerIdsForRequestedLayer(document, owner.selectedLayerIds, owner.activeLayerId, 'structural');
  const moving = new Set(movingIds.flatMap((id) => [...getLayerAndDescendantIds(document, id)]));
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const parts = new Map<string, string>();
  const siblings = new Map<string | null, typeof document.layers>();
  for (const layer of document.layers) {
    const group = siblings.get(layer.parentId) ?? [];
    group.push(layer);
    siblings.set(layer.parentId, group);
  }
  for (const group of siblings.values()) {
    group.forEach((layer, index) => parts.set(layer.id, layerMovePathPart(layer.name, group.length - index)));
  }
  return [...document.layers].reverse().map((layer) => {
    const path = [parts.get(layer.id) ?? layer.name];
    const seen = new Set([layer.id]);
    let parentId = layer.parentId;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) break;
      path.unshift(parts.get(parent.id) ?? parent.name);
      parentId = parent.parentId;
    }
    return { id: layer.id, path: layerMoveDestinationPath(path), group: layer.type === 'group', moving: moving.has(layer.id) };
  });
}

function sameStructure(actual: Document, expected: Document): boolean {
  return actual.layers.length === expected.layers.length && actual.layers.every((layer, index) => {
    const other = expected.layers[index];
    return other !== undefined && layer.id === other.id && layer.type === other.type
      && layer.parentId === other.parentId && layer.collapsed === other.collapsed
      && layer.clipToBelow === other.clipToBelow && layer.adjustmentScope === other.adjustmentScope;
  });
}

/** Copies the owned selection to a drop place. The store refuses a copy too big for memory by leaving the stack alone. */
export function performLayerDuplicate(owner: LayerMoveOwner, duplicate: () => void): string {
  const before = useEditorStore.getState();
  if (!layerMoveOwnerIsCurrent(owner, before)) return LAYER_MOVE_COPY.retired;
  const newest = () => useEditorStore.getState().history.undoStack.at(-1);
  const priorCommand = newest();
  try { duplicate(); } catch { /* A failed pixel copy rolls the stack back; what is on screen decides the sentence. */ }
  const after = useEditorStore.getState();
  return after.document && after.document.layers.length > owner.document.layers.length && newest() !== priorCommand
    ? LAYER_DRAG_COPY.duplicated : LAYER_DRAG_COPY.notDuplicated;
}

/** Projection is local metadata only; native publication and fresh History identity prove the outcome. */
export function performLayerMove(
  owner: LayerMoveOwner,
  targetId: string,
  position: LayerDropPosition,
  reorder: (layerId: string, targetId: string, position: LayerDropPosition) => void,
): string {
  const before = useEditorStore.getState();
  if (!layerMoveOwnerIsCurrent(owner, before)) return LAYER_MOVE_COPY.retired;
  const movingIds = operationLayerIdsForRequestedLayer(owner.document, owner.selectedLayerIds, owner.activeLayerId, 'structural');
  const target = owner.document.layers.find((layer) => layer.id === targetId);
  if (!target) return LAYER_MOVE_COPY.chooseDestination;
  if (movingIds.some((id) => getLayerAndDescendantIds(owner.document, id).has(targetId))) return LAYER_MOVE_COPY.movingDestination;
  if (position === 'inside' && target.type !== 'group') return LAYER_MOVE_COPY.groupRequired;
  const projected = reorderLayerSet(owner.document, movingIds, targetId, position);
  if (projected === owner.document) return LAYER_MOVE_COPY.noChange;
  const undoBefore = [...before.history.undoStack];
  const redoBefore = [...before.history.redoStack];
  const priorCommands = new Set([...undoBefore, ...redoBefore]);
  let threw = false;
  try { reorder(owner.activeLayerId, targetId, position); } catch { threw = true; }
  const after = useEditorStore.getState();
  const current = after.document;
  const undo = after.history.undoStack;
  const newest = undo[undo.length - 1];
  const prefix = undo.slice(0, -1);
  const expectedSelection = normalizeSelectedLayerIds(projected, normalizeSelectedLayerIds(owner.document, owner.selectedLayerIds));
  const editLayer = projected.layers.find((layer) => layer.id === owner.activeEditTarget?.layerId);
  const expectedEditTarget = editLayer && (owner.activeEditTarget?.kind === 'layer' || editLayer.hasMask)
    ? owner.activeEditTarget
    : projected.activeLayerId ? { kind: 'layer', layerId: projected.activeLayerId } : null;
  const proven = current !== null && current !== owner.document
    && current.id === owner.document.id && current.revision === owner.revision + 1
    && after.documentReplacementEpoch === owner.documentReplacementEpoch
    && current.activeLayerId === projected.activeLayerId && after.activeLayerId === projected.activeLayerId
    && after.activeEditTarget?.kind === expectedEditTarget?.kind
    && after.activeEditTarget?.layerId === expectedEditTarget?.layerId
    && sameIds(after.selectedLayerIds, expectedSelection) && sameStructure(current, projected)
    && newest !== undefined && newest.label === 'Reorder layer' && !priorCommands.has(newest)
    && commandPublishedForDocument(current) === newest && after.history.redoStack.length === 0
    && prefix.length <= undoBefore.length
    && prefix.every((command, index) => command === undoBefore[undoBefore.length - prefix.length + index]);
  if (proven) return threw ? LAYER_MOVE_COPY.appliedWithFailure : LAYER_MOVE_COPY.applied;
  const unchanged = layerMoveOwnerIsCurrent(owner, after) && after.history === before.history
    && after.history.undoStack.length === undoBefore.length
    && after.history.undoStack.every((command, index) => command === undoBefore[index])
    && after.history.redoStack.length === redoBefore.length
    && after.history.redoStack.every((command, index) => command === redoBefore[index]);
  return unchanged ? LAYER_MOVE_COPY.notApplied : LAYER_MOVE_COPY.uncertain;
}
