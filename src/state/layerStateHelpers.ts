import type { DrawableKind } from '@/engine/Compositor';
import { noteLayerCopy } from '@/lib/document/layerPixelRecord';
import { effectComparisonSummary } from '@/lib/effect/effectComparison';
import { effectSoloTargetAvailable, type EffectSoloTarget } from '@/lib/effect/effectSoloPreview';
import { duplicateLayerNameDraft } from '@/lib/layer/layerNames';
import { findAddedLightGroup } from '@/lib/shell/addLightState';
import { countNoun } from '@/lib/shell/copyFormat';
import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import {
  getLayerAndDescendantIds,
  replaceLayers,
  type Document,
} from '@/model/Document';
import type { LayerDropPosition, LayerFill } from '@/model/EditorValueTypes';
import {
  activeLayerOf,
  createId,
  findLayerById,
  isDefaultBlendIf,
  type BlendIf,
  type Layer,
} from '@/model/Layer';
import { clippingBaseForLayer, insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import type { SelectionCombineMode } from '@/model/Selection';
import { wholeShapeWithWords } from '@/model/shapeWithWords';

export const LAYER_BOUNDS_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add layer bounds to selection',
  intersect: 'Intersect layer bounds with selection',
  replace: 'Layer bounds to selection',
  subtract: 'Subtract layer bounds from selection',
};

export type LayerFlipAxis = 'horizontal' | 'vertical';
export const DEG_TO_RAD = Math.PI / 180;

export function layerRotateCommandLabel(degrees: number): string {
  if (Math.abs(degrees - 90) < 1e-6) {
    return 'Rotate layer 90° right';
  }

  if (Math.abs(degrees + 90) < 1e-6) {
    return 'Rotate layer 90° left';
  }

  return 'Rotate layer';
}

export type LayerCountHistoryVerb = 'Copy' | 'Duplicate' | 'Delete' | 'Group' | 'Lock' | 'Paste' | 'Unlock';

/** History label for a structural command over `count` selected roots. */
export function layerCountHistoryLabel(verb: LayerCountHistoryVerb, count: number): string {
  return count <= 1 ? `${verb} layer` : `${verb} ${countNoun(count, 'layer')}`;
}

/** True for either form `layerCountHistoryLabel` produces for this verb. */
export function isLayerCountHistoryLabel(label: string, verb: LayerCountHistoryVerb): boolean {
  if (label === `${verb} layer`) return true;
  const match = /^(\w+) ([1-9]\d*) layers$/.exec(label);
  return match !== null && match[1] === verb && Number(match[2]) > 1;
}

export interface LayerMutationState {
  activeEditTarget: { kind: DrawableKind; layerId: string } | null;
  activeLayerId: string | null;
  compareEffectsEnabled: boolean;
  compareEffectsPeek: boolean;
  effectSoloTarget: EffectSoloTarget | null;
  selectedLayerIds: string[];
  selectedEffectId: string | null;
}

export interface LayerMutationResult {
  document: Document;
  activeLayerId: string | null;
  activeEditTarget: { kind: DrawableKind; layerId: string } | null;
  compareEffectsEnabled: boolean;
  compareEffectsPeek: boolean;
  effectSoloTarget: EffectSoloTarget | null;
  pendingInitialFit: boolean;
  selectedLayerIds: string[];
  selectedEffectId: string | null;
}

/**
 * Open the destination group and every collapsed group above it.
 *
 * `flattenLayerTreeTopDown` renders no row for a collapsed group's children, so
 * without this a layer inserted into — or dropped onto — a closed folder
 * vanishes: it becomes the active layer with no row to highlight or focus, and
 * pressing Add Layer again simply does it twice. Expanding here rides the
 * caller's existing
 * `replaceLayers`, so the destination opens inside the same History entry as
 * the insert or the reorder; calling the store's collapse toggle instead would
 * mint a second “Toggle group” entry for a move the user made once.
 *
 * Returns a fresh array whose untouched entries keep their identity, so a
 * caller's no-op check still sees an unchanged stack when nothing expanded.
 */
export function expandAncestorGroups(layers: readonly Layer[], parentId: string | null): Layer[] {
  const source = [...layers];

  if (parentId === null) {
    return source;
  }

  const byId = new Map(source.map((layer) => [layer.id, layer] as const));
  const collapsedIds = new Set<string>();
  const seen = new Set<string>();
  let currentId: string | null = parentId;

  while (currentId !== null && !seen.has(currentId)) {
    seen.add(currentId);
    const current = byId.get(currentId);

    if (!current) {
      break;
    }

    if (current.type === 'group' && current.collapsed) {
      collapsedIds.add(current.id);
    }

    currentId = current.parentId ?? null;
  }

  if (collapsedIds.size === 0) {
    return source;
  }

  return source.map((layer) => (collapsedIds.has(layer.id) ? { ...layer, collapsed: false } : layer));
}

export function insertLayer(document: Document, layer: Layer, index: number): Document {
  const layers = expandAncestorGroups(document.layers, layer.parentId ?? null);
  const boundedIndex = Math.min(Math.max(index, 0), layers.length);
  layers.splice(boundedIndex, 0, layer);
  return replaceLayers(document, layers, layer.id);
}

export function layerFillColor(
  fill: LayerFill | `#${string}`,
  foregroundColor: string,
  backgroundColor: string,
): readonly [number, number, number, number] {
  if (fill.startsWith('#')) {
    return rgbaToLinearTuple(hexToRgba(fill));
  }

  if (fill === 'white') {
    return [1, 1, 1, 1];
  }

  if (fill === 'foreground') {
    return rgbaToLinearTuple(hexToRgba(foregroundColor));
  }

  if (fill === 'background') {
    return rgbaToLinearTuple(hexToRgba(backgroundColor));
  }

  return [0, 0, 0, 0];
}

export function setDocumentForLayerMutation(
  document: Document,
  state: LayerMutationState,
  selectedLayerIds: readonly string[] = state.selectedLayerIds,
): LayerMutationResult {
  const targetLayer = state.activeEditTarget
    ? findLayerById(document.layers, state.activeEditTarget?.layerId) ?? null
    : null;
  const activeEditTarget = targetLayer && targetLayer.id === document.activeLayerId
    && (state.activeEditTarget?.kind === 'layer' || targetLayer.hasMask)
    ? state.activeEditTarget
    : document.activeLayerId
      ? { kind: 'layer' as const, layerId: document.activeLayerId }
      : null;
  const comparisonAvailable = effectComparisonSummary(document).available;
  const activeLayerChanged = document.activeLayerId !== state.activeLayerId;
  const selectedEffectId = !activeLayerChanged
    && state.selectedEffectId
    && activeLayerOf(document)?.effects.some((effect) => effect.id === state.selectedEffectId)
    ? state.selectedEffectId
    : null;
  const effectSoloTarget = !activeLayerChanged
    && selectedEffectId === state.effectSoloTarget?.nodeId
    && effectSoloTargetAvailable(document, state.effectSoloTarget)
    ? state.effectSoloTarget
    : null;

  return {
    document,
    activeLayerId: document.activeLayerId,
    activeEditTarget,
    compareEffectsEnabled: comparisonAvailable && state.compareEffectsEnabled,
    compareEffectsPeek: comparisonAvailable && state.compareEffectsPeek,
    effectSoloTarget,
    pendingInitialFit: false,
    selectedLayerIds: sameLayerIdsOrNext(state.selectedLayerIds, normalizeSelectedLayerIds(document, selectedLayerIds)),
    selectedEffectId,
  };
}

/** Keep the current array when the ids did not change, so selection subscribers skip a re-render (one per slider tick). */
function sameLayerIdsOrNext(current: string[], next: string[]): string[] {
  return current.length === next.length && current.every((id, index) => id === next[index]) ? current : next;
}

/**
 * A shape with its words, as a badge is, stays one thing, and so does a light: what is made while it is chosen goes above
 * it, not inside.
 */
function wholeChosen(document: Document): Layer | null {
  const active = activeLayerOf(document);
  return active ? findAddedLightGroup(document, active.id) ?? wholeShapeWithWords(document, active) : null;
}

/** The group the active layer lies in, for what goes beside it. */
export function parentBesideActive(document: Document): string | null {
  return (wholeChosen(document) ?? activeLayerOf(document))?.parentId ?? null;
}

export function parentForNewLayer(document: Document): string | null {
  const active = activeLayerOf(document);
  return active?.type === 'group' && !wholeChosen(document) ? active.id : parentBesideActive(document);
}

export function insertionIndexAboveActive(document: Document, destinationParentId: string | null): number {
  const whole = wholeChosen(document);
  const below = whole && whole.parentId === destinationParentId ? whole.id : document.activeLayerId;
  return insertionIndexAboveClippingRun(document.layers, below, destinationParentId);
}

/** Words stand over the adjustments on the current layer too: one that lays white around a thing would hide them. */
export function insertionIndexForWords(document: Document, destinationParentId: string | null): number {
  const { layers } = document;
  let index = insertionIndexAboveActive(document, destinationParentId);
  for (let next = layers[index]; next?.type === 'adjustment' && next.parentId === destinationParentId; next = layers[index]) {
    index = insertionIndexAboveClippingRun(layers, next.id, destinationParentId);
  }
  return index;
}

/** Below the current layer, and below the layers clipped with it, so a clipping run is never split. */
export function insertionIndexBelowActive(document: Document): number {
  const active = activeLayerOf(document);
  if (!active) return document.layers.length;
  const under = expandedLayerTreeIds(document, clippingRunIdsForLayer(document, active.id));
  return document.layers.findIndex((layer) => under.has(layer.id));
}

export function cloneLayerForest(
  document: Document,
  rootIds: readonly string[],
  renamedLayerId?: string,
  requestedName?: string,
): {
  clones: Layer[];
  idMap: Map<string, string>;
  resourcePairs: Array<{ sourceId: string; target: Layer }>;
} {
  const rootIdSet = new Set(rootIds);
  const sourceIds = expandedLayerTreeIds(document, rootIds);
  const sourceLayers = document.layers.filter((layer) => sourceIds.has(layer.id));
  const idMap = new Map<string, string>();
  const rootNames = new Map<string, string>();
  const nameLayers = [...document.layers];

  for (const layer of sourceLayers) {
    idMap.set(layer.id, createId(layer.type === 'group' ? 'group' : 'layer'));

    if (rootIdSet.has(layer.id)) {
      const duplicateName = layer.id === renamedLayerId && requestedName?.trim()
        ? requestedName.trim()
        : duplicateLayerNameDraft(nameLayers, layer);
      rootNames.set(layer.id, duplicateName);
      nameLayers.push({ ...layer, name: duplicateName });
    }
  }

  const clones = sourceLayers.map((layer) => {
    const clonedId = idMap.get(layer.id);

    if (!clonedId) {
      throw new Error('Missing cloned layer id.');
    }

    const parentId = layer.parentId && idMap.has(layer.parentId) ? idMap.get(layer.parentId) ?? null : layer.parentId;

    return {
      ...layer,
      id: clonedId,
      parentId,
      name: layer.id === renamedLayerId && requestedName?.trim()
        ? requestedName.trim()
        : rootNames.get(layer.id) ?? layer.name,
      // A copy owns its adjustments and styles under fresh ids. Sharing the source's arrays
      // repeats every id, and the .gimpshop reader refuses a manifest with a repeated effect or
      // style id: the saved project would never open again. Empty lists stay shared.
      effects: layer.effects.length > 0 ? layer.effects.map((effect) => ({ ...effect, id: createId('node') })) : layer.effects,
      styles: layer.styles.length > 0 ? layer.styles.map((style) => ({ ...style, id: createId('style') })) : layer.styles,
    };
  });

  for (const [sourceId, copyId] of idMap) noteLayerCopy(document.id, sourceId, copyId);

  return {
    clones,
    idMap,
    resourcePairs: sourceLayers
      .map((layer, index) => ({ source: layer, target: clones[index] }))
      .filter((pair): pair is { source: Layer; target: Layer } => (
        pair.target !== undefined
        && (pair.source.type === 'raster' || pair.source.hasMask)
      ))
      .map((pair) => ({ sourceId: pair.source.id, target: pair.target })),
  };
}

export function insertClonesAfterSourceAnchors(
  document: Document,
  rootIds: readonly string[],
  clones: readonly Layer[],
  idMap: ReadonlyMap<string, string>,
): Layer[] {
  const cloneById = new Map(clones.map((clone) => [clone.id, clone]));
  const insertionsByAnchor = new Map<number, Layer[]>();

  for (const rootId of rootIds) {
    const forestIds = expandedLayerTreeIds(document, [rootId]);
    const anchorIds = new Set(forestIds);

    for (const runId of clippingRunIdsForLayer(document, rootId)) {
      anchorIds.add(runId);
    }

    const anchorIndex = document.layers.reduce(
      (lastIndex, layer, index) => (anchorIds.has(layer.id) ? index : lastIndex),
      -1,
    );
    if (anchorIndex < 0) {
      continue;
    }

    const rootClones = document.layers.flatMap((layer) => {
      if (!forestIds.has(layer.id)) {
        return [];
      }

      const cloneId = idMap.get(layer.id);
      const clone = cloneId ? cloneById.get(cloneId) : undefined;
      return clone ? [clone] : [];
    });
    const existing = insertionsByAnchor.get(anchorIndex);

    if (existing) {
      existing.push(...rootClones);
    } else {
      insertionsByAnchor.set(anchorIndex, rootClones);
    }
  }

  return document.layers.flatMap((layer, index) => [
    layer,
    ...(insertionsByAnchor.get(index) ?? []),
  ]);
}

/** The stack with the copied roots where a drop on `targetId` puts them, or null when there is no such place. */
export function insertClonesAtDrop(
  document: Document,
  rootIds: readonly string[],
  clones: readonly Layer[],
  idMap: ReadonlyMap<string, string>,
  { targetId, position }: { readonly targetId: string; readonly position: LayerDropPosition },
): Layer[] | null {
  const target = findLayerById(document.layers, targetId);
  if (!target || (position === 'inside' && target.type !== 'group')) return null;
  const cloneRootIds = rootIds.flatMap((id) => idMap.get(id) ?? []);
  return reorderLayerSet({ ...document, layers: [...document.layers, ...clones] }, cloneRootIds, targetId, position).layers;
}

function getLayerAncestorIds(document: Document, layerId: string): Set<string> {
  const ancestorIds = new Set<string>();
  let parentId = findLayerById(document.layers, layerId)?.parentId ?? null;

  while (parentId) {
    ancestorIds.add(parentId);
    parentId = findLayerById(document.layers, parentId)?.parentId ?? null;
  }

  return ancestorIds;
}

/**
 * Canonicalizes the editor's layer selection without changing its meaning.
 * IDs are stored in document order so session equality and history snapshots
 * remain deterministic. A non-empty document always retains one selected
 * layer, and the document's active layer is always part of that selection.
 */
export function normalizeSelectedLayerIds(
  document: Document,
  selectedLayerIds: readonly string[],
  activeLayerId: string | null = document.activeLayerId,
): string[] {
  if (document.layers.length === 0) {
    return [];
  }

  const validIds = new Set(document.layers.map((layer) => layer.id));
  const activeId = activeLayerId && validIds.has(activeLayerId)
    ? activeLayerId
    : document.activeLayerId && validIds.has(document.activeLayerId)
      ? document.activeLayerId
      : document.layers[document.layers.length - 1]?.id ?? null;
  const requestedIds = new Set(selectedLayerIds.filter((layerId) => validIds.has(layerId)));

  if (activeId) {
    requestedIds.add(activeId);
  }

  return document.layers
    .filter((layer) => requestedIds.has(layer.id))
    .map((layer) => layer.id);
}

export type LayerSelectionOperationKind = 'property' | 'structural';

function clippingRunIdsForLayer(document: Document, layerId: string): string[] {
  const layer = findLayerById(document.layers, layerId);

  if (!layer) {
    return [];
  }

  const base = layer.clipToBelow ? clippingBaseForLayer(document.layers, layer.id) : layer;

  if (!base) {
    return [layer.id];
  }

  const siblings = document.layers.filter((candidate) => candidate.parentId === base.parentId);
  const baseIndex = siblings.findIndex((candidate) => candidate.id === base.id);

  if (baseIndex < 0) {
    return [layer.id];
  }

  const runIds = [base.id];

  for (let index = baseIndex + 1; siblings[index]?.clipToBelow; index += 1) {
    const clipped = siblings[index];

    if (clipped) {
      runIds.push(clipped.id);
    }
  }

  return runIds.includes(layer.id) ? runIds : [layer.id];
}

/**
 * Derives the non-overlapping targets for one set-aware command.
 *
 * - Property commands assign one absolute value to every explicitly selected
 *   layer. Each valid id appears once, so the active member can never be
 *   normalized out from underneath the Layers-panel control that describes it.
 * - For structural commands, a selected ancestor group owns its descendants,
 *   so descendants are removed from the operation set.
 * - Structural commands preserve the explicitly selected same-parent clipping
 *   members as one ordered block. Unselected dependents are never silently
 *   added to the operation.
 */
export function normalizeLayerOperationIds(
  document: Document,
  selectedLayerIds: readonly string[],
  kind: LayerSelectionOperationKind,
): string[] {
  const requestedIds = new Set(selectedLayerIds);
  const selected = document.layers
    .filter((layer) => requestedIds.has(layer.id))
    .map((layer) => layer.id);

  if (kind === 'property') {
    return selected;
  }

  const selectedSet = new Set(selected);
  const roots = selected.filter((layerId) => {
    const ancestors = getLayerAncestorIds(document, layerId);
    return ![...ancestors].some((ancestorId) => selectedSet.has(ancestorId));
  });

  return roots;
}

export function operationLayerIdsForRequestedLayer(
  document: Document,
  selectedLayerIds: readonly string[],
  requestedLayerId: string,
  kind: LayerSelectionOperationKind,
  includeSelection = true,
): string[] {
  return normalizeLayerOperationIds(
    document,
    includeSelection && selectedLayerIds.includes(requestedLayerId) ? selectedLayerIds : [requestedLayerId],
    kind,
  );
}

export function updateLayerSet(
  document: Document,
  layerIds: readonly string[],
  updater: (layer: Layer) => Layer,
): Document {
  const targetIds = new Set(layerIds);
  let changed = false;
  const layers = document.layers.map((layer) => {
    if (!targetIds.has(layer.id)) {
      return layer;
    }

    const updated = updater(layer);
    changed ||= updated !== layer;
    return updated;
  });

  return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
}

/** `next` (already normalized) on each named layer; a layer already holding it keeps its identity. */
export function withLayerBlendIf(document: Document, layerIds: readonly string[], next: BlendIf): Document {
  return updateLayerSet(document, layerIds, (layer) => {
    // A fully open Blend If is the absence of the property, not a value: dropping the key
    // keeps an untouched layer byte-identical to one that never carried it.
    if (isDefaultBlendIf(next)) {
      if (!layer.blendIf) {
        return layer;
      }

      const { blendIf: _blendIf, ...rest } = layer;
      return rest;
    }

    const current = layer.blendIf;
    if (
      current
      && current.channel === next.channel
      && current.thisLayer.blackFull === next.thisLayer.blackFull
      && current.thisLayer.blackFade === next.thisLayer.blackFade
      && current.thisLayer.whiteFade === next.thisLayer.whiteFade
      && current.thisLayer.whiteFull === next.thisLayer.whiteFull
      && current.underlying.blackFull === next.underlying.blackFull
      && current.underlying.blackFade === next.underlying.blackFade
      && current.underlying.whiteFade === next.underlying.whiteFade
      && current.underlying.whiteFull === next.underlying.whiteFull
    ) {
      return layer;
    }

    return { ...layer, blendIf: next };
  });
}

export function expandedLayerTreeIds(document: Document, rootIds: readonly string[]): Set<string> {
  const expanded = new Set<string>();

  for (const rootId of rootIds) {
    for (const layerId of getLayerAndDescendantIds(document, rootId)) {
      expanded.add(layerId);
    }
  }

  return expanded;
}

export function isolateLayerVisibilityInDocument(document: Document, layerId: string): Document {
  if (!document.layers.some((layer) => layer.id === layerId)) {
    return document;
  }

  const targetPathIds = [layerId, ...getLayerAncestorIds(document, layerId)];
  const visibleIds = new Set(targetPathIds);
  const preservedVisibilityIds = getLayerAndDescendantIds(document, layerId);

  // A hidden base suppresses its whole clipping run. A group base needs its
  // existing visible children to supply that run's alpha.
  for (const targetId of targetPathIds) {
    const base = clippingBaseForLayer(document.layers, targetId);
    if (!base) continue;

    visibleIds.add(base.id);
    if (base.type === 'group') {
      for (const descendantId of getLayerAndDescendantIds(document, base.id)) {
        preservedVisibilityIds.add(descendantId);
      }
    }
  }

  let changed = false;
  const layers = document.layers.map((layer) => {
    const visible = visibleIds.has(layer.id) || (preservedVisibilityIds.has(layer.id) && layer.visible);
    if (layer.visible === visible) return layer;

    changed = true;
    return { ...layer, visible };
  });

  return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
}

/**
 * Turns solo off: each layer takes its saved visibility, and a layer the snapshot does not
 * know (added during solo, or no snapshot at all) is shown. Returns `document` when nothing changes.
 */
export function restoreLayerVisibilityInDocument(document: Document, savedVisibility: ReadonlyMap<string, boolean> | null): Document {
  let changed = false;
  const layers = document.layers.map((layer) => {
    const visible = savedVisibility?.get(layer.id) ?? true;
    if (layer.visible === visible) return layer;

    changed = true;
    return { ...layer, visible };
  });

  return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
}

/** The next layer in hand is the one below in the same group, as in Photoshop; at the bottom it is the one above, then the group itself. */
export function removeLayerForest(document: Document, rootIds: readonly string[]): Document {
  const ids = expandedLayerTreeIds(document, rootIds);
  const layers = document.layers.filter((layer) => !ids.has(layer.id));
  const removedIndex = document.layers.findIndex((layer) => ids.has(layer.id));
  const parentId = document.layers[removedIndex]?.parentId ?? null;
  const beside = document.layers.flatMap((layer, index) => !ids.has(layer.id) && (layer.parentId ?? null) === parentId ? [{ id: layer.id, below: index < removedIndex }] : []);
  const next = beside.filter(({ below }) => below).at(-1) ?? beside[0] ?? layers.find(({ id }) => id === parentId) ?? layers.at(-1);
  return replaceLayers(document, layers, next?.id ?? null);
}

export function reorderLayerSet(
  document: Document,
  layerIds: readonly string[],
  targetId: string,
  position: LayerDropPosition,
): Document {
  const movingIds = normalizeLayerOperationIds(document, layerIds, 'structural');
  const movingSet = new Set(movingIds);

  if (movingSet.size === 0 || movingSet.has(targetId)) {
    return document;
  }

  const target = findLayerById(document.layers, targetId);

  if (!target || (position === 'inside' && target.type !== 'group')) {
    return document;
  }

  for (const movingId of movingIds) {
    if (getLayerAndDescendantIds(document, movingId).has(targetId)) {
      return document;
    }
  }

  const nextParentId = position === 'inside' && target.type === 'group' ? target.id : target.parentId;
  const movingLayers = document.layers
    .filter((layer) => movingSet.has(layer.id))
    .map((layer) => (layer.parentId === nextParentId ? layer : { ...layer, parentId: nextParentId }));
  const withoutMoving = document.layers.filter((layer) => !movingSet.has(layer.id));
  const targetIndex = withoutMoving.findIndex((layer) => layer.id === targetId);

  if (targetIndex < 0) {
    return document;
  }

  let insertIndex = position === 'below' ? targetIndex : targetIndex + 1;
  if (position === 'inside') {
    const descendants = getLayerAndDescendantIds({ ...document, layers: withoutMoving }, targetId);
    let lastDescendantIndex = targetIndex;
    for (let index = withoutMoving.length - 1; index >= 0; index -= 1) {
      if (descendants.has(withoutMoving[index]!.id)) {
        lastDescendantIndex = Math.max(targetIndex, index);
        break;
      }
    }
    insertIndex = lastDescendantIndex + 1;
  } else if (position === 'above' && target.type === 'group') {
    // Advance past contiguous descendants of the group so dropping above a group
    // does not splice into its run, while stopping before any intervening sibling.
    const descendants = getLayerAndDescendantIds({ ...document, layers: withoutMoving }, targetId);
    while (insertIndex < withoutMoving.length && descendants.has(withoutMoving[insertIndex]!.id)) {
      insertIndex += 1;
    }
  }
  withoutMoving.splice(Math.max(0, insertIndex), 0, ...movingLayers);
  const reordered = expandAncestorGroups(withoutMoving, nextParentId);
  const unchanged = reordered.every((layer, index) => layer === document.layers[index]);
  return unchanged ? document : replaceLayers(document, reordered, document.activeLayerId);
}

export function moveLayerOneStep(document: Document, layerId: string, direction: -1 | 1): Document {
  const layer = findLayerById(document.layers, layerId);

  if (!layer) {
    return document;
  }

  const siblings = document.layers.filter((candidate) => candidate.parentId === layer.parentId);
  const siblingIndex = siblings.findIndex((candidate) => candidate.id === layerId);
  const targetSibling = siblings[siblingIndex + direction];

  if (!targetSibling) {
    return document;
  }

  const nextLayers = [...document.layers];
  const fromIndex = nextLayers.findIndex((candidate) => candidate.id === layerId);
  const toIndex = nextLayers.findIndex((candidate) => candidate.id === targetSibling.id);
  const [removed] = nextLayers.splice(fromIndex, 1);

  if (!removed) {
    return document;
  }

  nextLayers.splice(toIndex, 0, removed);
  return replaceLayers(document, nextLayers, layerId);
}

export function moveLayerToSiblingBoundary(document: Document, layerId: string, direction: -1 | 1): Document {
  const layer = findLayerById(document.layers, layerId);

  if (!layer) {
    return document;
  }

  const siblings = document.layers.filter((candidate) => candidate.parentId === layer.parentId);
  const targetSibling = direction > 0 ? siblings[siblings.length - 1] : siblings[0];

  if (!targetSibling || targetSibling.id === layerId) {
    return document;
  }

  const nextLayers = document.layers.filter((candidate) => candidate.id !== layerId);
  const targetIndex = nextLayers.findIndex((candidate) => candidate.id === targetSibling.id);

  if (targetIndex < 0) {
    return document;
  }

  nextLayers.splice(direction > 0 ? targetIndex + 1 : targetIndex, 0, layer);
  return replaceLayers(document, nextLayers, layerId);
}

export function moveLayerSetOneStep(
  document: Document,
  layerIds: readonly string[],
  direction: -1 | 1,
): Document {
  const rootIds = normalizeLayerOperationIds(document, layerIds, 'structural');
  if (rootIds.length === 0) return document;

  const rootsByParent = new Map<string | null, Set<string>>();
  for (const rootId of rootIds) {
    const layer = findLayerById(document.layers, rootId);
    if (!layer) continue;
    let group = rootsByParent.get(layer.parentId);
    if (!group) {
      group = new Set<string>();
      rootsByParent.set(layer.parentId, group);
    }
    group.add(rootId);
  }

  const nextLayers = [...document.layers];
  let changed = false;

  for (const [parentId, selectedInParent] of rootsByParent) {
    const siblingIndices: number[] = [];
    const siblings: Layer[] = [];
    for (let index = 0; index < nextLayers.length; index += 1) {
      const candidate = nextLayers[index]!;
      if (candidate.parentId === parentId) {
        siblingIndices.push(index);
        siblings.push(candidate);
      }
    }

    if (direction > 0) {
      for (let k = siblings.length - 2; k >= 0; k -= 1) {
        if (selectedInParent.has(siblings[k]!.id) && !selectedInParent.has(siblings[k + 1]!.id)) {
          const temp = siblings[k]!;
          siblings[k] = siblings[k + 1]!;
          siblings[k + 1] = temp;
          changed = true;
        }
      }
    } else {
      for (let k = 1; k < siblings.length; k += 1) {
        if (selectedInParent.has(siblings[k]!.id) && !selectedInParent.has(siblings[k - 1]!.id)) {
          const temp = siblings[k]!;
          siblings[k] = siblings[k - 1]!;
          siblings[k - 1] = temp;
          changed = true;
        }
      }
    }

    for (let k = 0; k < siblingIndices.length; k += 1) {
      nextLayers[siblingIndices[k]!] = siblings[k]!;
    }
  }

  return changed ? replaceLayers(document, nextLayers, document.activeLayerId) : document;
}

export function moveLayerSetToSiblingBoundary(
  document: Document,
  layerIds: readonly string[],
  direction: -1 | 1,
): Document {
  const rootIds = normalizeLayerOperationIds(document, layerIds, 'structural');
  if (rootIds.length === 0) return document;

  const rootsByParent = new Map<string | null, Set<string>>();
  for (const rootId of rootIds) {
    const layer = findLayerById(document.layers, rootId);
    if (!layer) continue;
    let group = rootsByParent.get(layer.parentId);
    if (!group) {
      group = new Set<string>();
      rootsByParent.set(layer.parentId, group);
    }
    group.add(rootId);
  }

  const nextLayers = [...document.layers];
  let changed = false;

  for (const [parentId, selectedInParent] of rootsByParent) {
    const siblingIndices: number[] = [];
    const siblings: Layer[] = [];
    for (let index = 0; index < nextLayers.length; index += 1) {
      const candidate = nextLayers[index]!;
      if (candidate.parentId === parentId) {
        siblingIndices.push(index);
        siblings.push(candidate);
      }
    }

    const moving = siblings.filter((layer) => selectedInParent.has(layer.id));
    const staying = siblings.filter((layer) => !selectedInParent.has(layer.id));
    const reordered = direction > 0 ? [...staying, ...moving] : [...moving, ...staying];

    for (let k = 0; k < siblingIndices.length; k += 1) {
      if (reordered[k] !== siblings[k]) changed = true;
      nextLayers[siblingIndices[k]!] = reordered[k]!;
    }
  }

  return changed ? replaceLayers(document, nextLayers, document.activeLayerId) : document;
}
