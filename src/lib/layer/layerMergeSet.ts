import { passThroughGroupEligible } from '@/engine/groupCompositing';
import { countNoun } from '@/lib/shell/copyFormat';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import { isDefaultBlendIf, type Layer } from '@/model/Layer';
import { clippingBaseForLayer, insertionIndexAboveClippingRun, layerCanBeClippingBase } from '@/model/LayerClipping';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import { layerMergeDownLockReason } from './layerMerge';

/** `visible` flattens what shows and keeps hidden layers; `selected` merges the picked layers, or one group's contents. */
export type LayerMergeSetKind = 'selected' | 'visible';

export interface LayerMergeSetPlan {
  readonly kind: LayerMergeSetKind;
  /** What to render for the merged pixels. */
  readonly readTarget: Document;
  /** Array index, in the source document, whose place the merged layer takes. */
  readonly replacesIndex: number;
  readonly removedIds: ReadonlySet<string>;
  /** The merged layer's own settings: a single base keeps the blending that would otherwise be lost over transparency. */
  readonly merged: Pick<Layer, 'blendMode' | 'blendIf' | 'clipToBelow' | 'name' | 'opacity' | 'parentId'>;
  readonly mergedCount: number;
  /** A merged layer mixed with one that is not merged, so the photo can change. The stack alone cannot tell whether it does. */
  readonly mayLookDifferent: boolean;
  /** Hidden layers inside the set, which are in nobody's pixels. */
  readonly leftOut: number;
}

export interface LayerMergeSetMeta {
  disabledReason?: string;
  label: string;
  plan: LayerMergeSetPlan | null;
}

const draws = (layer: Layer) => layer.visible && layer.opacity > 0;

/** Whether a drawn layer's result depends on what lies under it, looking into pass-through groups. */
function readsBackdrop(layers: readonly Layer[], layer: Layer): boolean {
  if (!draws(layer)) return false;
  if (layer.type === 'adjustment' || !isDefaultBlendIf(layer.blendIf)) return true;
  if (layer.type === 'group' && layer.blendMode === 'pass-through') {
    const children = layers.filter((child) => child.parentId === layer.id);
    return passThroughGroupEligible(layer, 'full', children)
      && children.some((child) => !child.clipToBelow && readsBackdrop(layers, child));
  }
  return layer.blendMode !== 'normal';
}

function subtree(document: Document, roots: readonly Layer[]): Set<string> {
  return new Set(roots.flatMap((root) => [...getLayerAndDescendantIds(document, root.id)]));
}

function lockReason(document: Document, removed: ReadonlySet<string>): string | null {
  for (const layer of document.layers) {
    const reason = removed.has(layer.id) ? layerMergeDownLockReason(document, layer) : null;
    if (reason) return reason;
  }
  return null;
}

function planVisible(document: Document): LayerMergeSetPlan | string {
  const visible = effectivelyVisibleLayers(document);
  const content = visible.filter((layer) => layer.type !== 'group');
  if (content.length < 2) return 'Show at least two layers first';
  const visibleIds = new Set(visible.map((layer) => layer.id));
  // A group that still holds a hidden layer stays, so that layer keeps its place.
  const removedIds = new Set(visible.filter((layer) => layer.type !== 'group'
    || [...getLayerAndDescendantIds(document, layer.id)].every((id) => visibleIds.has(id))).map((layer) => layer.id));
  const locked = lockReason(document, removedIds);
  if (locked) return locked;
  return {
    kind: 'visible',
    merged: { blendIf: undefined, blendMode: 'normal', clipToBelow: false, name: content[0]!.name + ' merged', opacity: 1, parentId: null },
    mergedCount: content.length,
    leftOut: 0,
    mayLookDifferent: false,
    readTarget: document,
    removedIds,
    replacesIndex: document.layers.findIndex((layer) => layer.parentId === null && visibleIds.has(layer.id)),
  };
}

function planSelected(document: Document, roots: readonly Layer[]): LayerMergeSetPlan | string {
  if (roots.length === 0) return 'Select a layer first';
  if (roots.length === 1 && roots[0]!.type !== 'group') return 'Select two or more layers, or a group, first';
  const parentId = roots[0]!.parentId;
  if (roots.some((root) => root.parentId !== parentId)) return 'Select layers in the same group first';
  const { layers } = document;
  const removedIds = subtree(document, roots);
  if (!layers.some((layer) => removedIds.has(layer.id) && layer.type !== 'group')) return 'The group is empty';
  const locked = lockReason(document, removedIds);
  if (locked) return locked;

  const rootIds = new Set(roots.map((root) => root.id));
  const baseOf = new Map(roots.map((root) => [root.id, clippingBaseForLayer(layers, root.id)]));
  const keepsClip = (root: Layer) => root.clipToBelow && rootIds.has(baseOf.get(root.id)?.id ?? '');
  const free = roots.filter((root) => !keepsClip(root));
  // Every free layer clipped to one layer outside the set: the merged layer is clipped to it instead.
  const outsideBase = baseOf.get(free[0]!.id) ?? null;
  const clipToBelow = outsideBase !== null && free.every((root) => baseOf.get(root.id)?.id === outsideBase.id);

  const freeDrawn = free.filter(draws);
  const lowest = freeDrawn[0];
  if (!lowest) return 'Show at least one of these layers first';
  if (freeDrawn.every((root) => root.type === 'adjustment')) return 'Select a layer with pixels too';
  // Over transparency a lone base loses its blending, so the merged layer carries it. An adjustment above a blended
  // base would otherwise strip that blend too.
  const inherits = layerCanBeClippingBase(lowest) && freeDrawn.slice(1).every((root) => root.type === 'adjustment' && readsBackdrop(layers, lowest));

  const rendered = layers.filter((layer) => removedIds.has(layer.id)).map((layer): Layer => {
    if (!rootIds.has(layer.id)) return layer;
    const clip = keepsClip(layer);
    return {
      ...layer,
      parentId: null,
      clipToBelow: clip,
      ...(layer.type === 'adjustment' ? { adjustmentScope: clip ? 'clipping-base' : 'backdrop' } : {}),
      ...(inherits && layer.id === lowest.id ? { blendIf: undefined, blendMode: 'normal', opacity: 1 } : {}),
    };
  });

  const siblings = layers.filter((layer) => layer.parentId === parentId);
  const drawn = roots.filter(draws);
  const lowestAt = siblings.indexOf(drawn[0]!);
  const topmostAt = siblings.indexOf(drawn.at(-1)!);
  const seenBetween = siblings.slice(lowestAt, topmostAt).some((layer) => !rootIds.has(layer.id) && draws(layer));
  const seenBelow = effectivelyVisibleLayers(document).some((layer) => layer.type !== 'group' && !removedIds.has(layer.id)
    && layers.indexOf(layer) < layers.indexOf(drawn[0]!));
  const losesBackdrop = freeDrawn.some((root) => (inherits && root.id === lowest.id
    ? root.blendMode === 'pass-through' && readsBackdrop(layers, { ...root, blendIf: undefined })
    : readsBackdrop(layers, root)));
  const dependents = siblings.filter((layer) => !rootIds.has(layer.id) && rootIds.has(clippingBaseForLayer(layers, layer.id)?.id ?? '') && draws(layer));
  const mixedClip = !clipToBelow && free.some((root) => draws(root) && root.clipToBelow);
  // Each clipped layer covers a see-through base a little more, so one layer in place of two can show more of the base.
  const mayLookDifferent = (clipToBelow && freeDrawn.length > 1) || seenBetween || (seenBelow && losesBackdrop) || mixedClip || (dependents.length > 0 && freeDrawn.length > 1);

  const content = (list: readonly Layer[]) => list.filter((layer) => layer.type !== 'group').length;
  const leftOut = content(rendered) - content(effectivelyVisibleLayers({ ...document, layers: rendered }));

  return {
    kind: 'selected',
    merged: {
      blendIf: inherits ? lowest.blendIf : undefined,
      blendMode: inherits && lowest.blendMode !== 'pass-through' ? lowest.blendMode : 'normal',
      clipToBelow,
      name: roots.length === 1 ? roots[0]!.name : lowest.name + ' merged',
      opacity: inherits ? lowest.opacity : 1,
      parentId,
    },
    mergedCount: content(rendered) - leftOut,
    leftOut,
    mayLookDifferent,
    readTarget: { ...document, activeLayerId: null, layers: rendered, revision: document.revision + 1_000_003, selection: null },
    removedIds,
    replacesIndex: layers.indexOf(drawn.at(-1)!),
  };
}

/**
 * What Merge Layers, Merge Group or Merge Visible would do now, or why it cannot. `rootIds` are the selection's
 * structural roots, in stack order; `visible` ignores them.
 */
export function layerMergeSetMeta(document: Document | null, kind: LayerMergeSetKind, rootIds: readonly string[] = []): LayerMergeSetMeta {
  const roots = document?.layers.filter((layer) => rootIds.includes(layer.id)) ?? [];
  const label = kind === 'visible' ? 'Merge Visible' : roots.length === 1 && roots[0]!.type === 'group' ? 'Merge Group' : 'Merge Layers';
  if (!document) return { disabledReason: 'Open or create a document first', label, plan: null };
  const plan = kind === 'visible' ? planVisible(document) : planSelected(document, roots);
  return typeof plan === 'string' ? { disabledReason: plan, label, plan: null } : { label, plan };
}

/** "Merged 3 layers", with what else the person should know. */
export function layerMergeSetDone(label: string, plan: LayerMergeSetPlan, looksDifferent: boolean): string {
  const done = label === 'Merge Group' ? 'Merged the group' : 'Merged ' + countNoun(plan.mergedCount, 'layer');
  const notes = [
    ...(looksDifferent ? ['The photo looks different, because they mixed with layers that were not merged.'] : []),
    ...(plan.leftOut > 0 ? [countNoun(plan.leftOut, 'hidden layer') + (plan.leftOut === 1 ? ' was' : ' were') + ' left out.'] : []),
  ];
  return notes.length === 0 ? done : [done + '.', ...notes].join(' ');
}

/** The stack with the merged layer in place of what it replaces. */
export function layersAfterMergeSet(document: Document, plan: LayerMergeSetPlan, merged: Layer): Layer[] {
  const { layers } = document;
  const kept = (layer: Layer) => !plan.removedIds.has(layer.id);
  const after = layers.filter(kept);
  let at = layers.slice(0, plan.replacesIndex).filter(kept).length;
  // An unclipped layer set down inside another base's clipping run would take over the rest of it, so it goes above.
  for (let index = at; !merged.clipToBelow && index < after.length; index += 1) {
    const layer = after[index]!;
    if (layer.parentId !== merged.parentId) continue;
    const base = clippingBaseForLayer(layers, layer.id);
    if (!base || plan.removedIds.has(base.id)) break;
    at = index + 1;
  }
  after.splice(at, 0, merged);
  // A layer whose base was merged clips to the merged layer when that is now its base, and otherwise stands alone.
  return after.map((layer) => {
    const base = layer.clipToBelow ? clippingBaseForLayer(layers, layer.id) : null;
    return base && plan.removedIds.has(base.id) && clippingBaseForLayer(after, layer.id)?.id !== merged.id
      ? { ...layer, clipToBelow: false } : layer;
  });
}

/** The document as Stamp Selected reads it: it changes none of the layers, so their locks do not matter. */
export const unlockedCopy = (document: Document): Document => ({ ...document, layers: document.layers.map((layer) => (layer.locked ? { ...layer, locked: false } : layer)) });

/** The stack with the stamped layer above the topmost of the layers it shows, and above what is clipped to that one. */
export function layersWithStamp(document: Document, rootIds: readonly string[], stamped: Layer): Layer[] {
  const top = document.layers.filter((layer) => rootIds.includes(layer.id)).at(-1);
  const after = [...document.layers];
  after.splice(insertionIndexAboveClippingRun(document.layers, top?.id ?? null, stamped.parentId), 0, stamped);
  return after;
}

/** ⌘E merges the selection when it holds several layers or a group, and otherwise merges the active layer down. */
export function layerMergeKeyMergesSelection(document: Document, rootIds: readonly string[]): boolean {
  return rootIds.length > 1 || (rootIds.length === 1 && document.layers.some((layer) => layer.id === rootIds[0] && layer.type === 'group'));
}
