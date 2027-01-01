import { planLayerGrouping, projectLayerGrouping } from '@/lib/layer/layerGrouping';
import { arrowText } from '@/lib/shell/copyFormat';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import { createGroupLayer, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { layerName } from '@/state/editorStateHelpers';
import { LAYER_GROUPING_REVIEW_COPY as COPY } from './layerGroupingReviewCopy';

interface GroupingRow {
  readonly id: string;
  readonly path: string;
  readonly descendants: number;
  readonly hidden: boolean;
  readonly collapsed: boolean;
  readonly locked: boolean;
}
interface Relationship {
  readonly clipToBelow: boolean;
  readonly baseId: string | null;
  readonly scope: Layer['adjustmentScope'];
  readonly scopeTargetId: string | null;
}
export interface GroupingReview {
  readonly suggestedName: string;
  readonly roots: readonly GroupingRow[];
  readonly destination: string;
  readonly destinationHidden: boolean;
  readonly destinationCollapsed: boolean;
  readonly position: number;
  readonly siblings: number;
  readonly above: string | null;
  readonly below: string | null;
  readonly consequences: readonly { readonly id: string; readonly path: string; readonly before: string; readonly after: string }[];
  readonly reason: string | null;
}

function sameFields<T extends object>(expected: T, actual: T, except: readonly (keyof T)[] = []): boolean {
  const keys = Reflect.ownKeys(expected);
  return keys.length === Reflect.ownKeys(actual).length && keys.every((key) => Object.hasOwn(actual, key)
    && (except.includes(key as keyof T) || Object.is(Reflect.get(expected, key), Reflect.get(actual, key))));
}

function paths(document: Document): (id: string) => string {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  if (byId.size !== document.layers.length) throw new Error(COPY.invalid);
  return (id) => {
    const parts: string[] = [], seen = new Set<string>();
    let cursor: Layer | undefined = byId.get(id);
    if (!cursor) throw new Error(COPY.invalid);
    while (cursor) {
      if (seen.has(cursor.id)) throw new Error(COPY.invalid);
      seen.add(cursor.id);
      parts.unshift(cursor.name);
      if (!cursor.parentId) break;
      cursor = byId.get(cursor.parentId);
      if (!cursor || cursor.type !== 'group') throw new Error(COPY.invalid);
    }
    return parts.reduce((path, part) => path ? arrowText(path, part) : part, '');
  };
}

function visibility(document: Document, id: string): Pick<GroupingRow, 'hidden' | 'collapsed' | 'locked'> {
  const result = { hidden: false, collapsed: false, locked: false }, seen = new Set<string>();
  let layer = document.layers.find((entry) => entry.id === id);
  while (layer && !seen.has(layer.id)) {
    seen.add(layer.id);
    result.hidden ||= !layer.visible;
    result.collapsed ||= layer.type === 'group' && layer.collapsed;
    result.locked ||= layer.locked;
    layer = document.layers.find((entry) => entry.id === layer?.parentId);
  }
  return result;
}

function relationship(document: Document, layer: Layer): Relationship {
  const baseId = clippingBaseForLayer(document.layers, layer.id)?.id ?? null;
  return { clipToBelow: layer.clipToBelow, baseId, scope: layer.adjustmentScope,
    scopeTargetId: layer.type !== 'adjustment' ? null : layer.adjustmentScope === 'group' ? layer.parentId
      : layer.adjustmentScope === 'clipping-base' ? baseId : null };
}

/** One phrase per fact: a clipped adjustment that changes only its clip names that layer once, not twice. */
function describe(value: Relationship, path: (id: string) => string, adjustment: boolean, groupId: string): string {
  const target = (id: string | null) => id === groupId ? COPY.newGroup : id ? path(id) : COPY.none;
  if (adjustment && value.scope === 'clipping-base' && value.clipToBelow) return COPY.changesOnly(target(value.baseId));
  const clipping = value.clipToBelow ? COPY.clippedTo(target(value.baseId)) : COPY.notClipped;
  if (!adjustment) return clipping;
  const scope = value.scope === 'group' && value.scopeTargetId ? COPY.changesGroup(target(value.scopeTargetId))
    : value.scope === 'clipping-base' ? COPY.changesClip : COPY.changesBelow;
  return clipping + ' · ' + scope;
}

/** Retain complete detached metadata; the temporary projection never escapes this call. */
export function buildGroupingReview(document: Document, selectedIds: readonly string[]): GroupingReview {
  const suggestedName = layerName(document, 'Group');
  const failed: GroupingReview = { suggestedName, roots: [], destination: '', destinationHidden: false,
    destinationCollapsed: false, position: 0, siblings: 0, above: null, below: null, consequences: [], reason: COPY.invalid };
  try {
    const path = paths(document);
    // The native ancestor walk assumes canonical parentage; refuse malformed review input before entering it.
    for (const layer of document.layers) path(layer.id);
    const plan = planLayerGrouping(document, selectedIds);
    if (!plan || plan.rootIds.length === 0) return failed;
    let id = '\u0000group-review';
    while (document.layers.some((layer) => layer.id === id)) id += ':';
    const group = createGroupLayer({ id, name: COPY.newGroup, width: document.width, height: document.height, parentId: plan.parentId });
    const projected = projectLayerGrouping(document, plan, group);
    const afterPath = paths(projected);
    if (!sameFields(document, projected, ['layers', 'activeLayerId', 'revision'])) return failed;
    const groupIsClipped = clippingBaseForLayer(projected.layers, id) !== null;
    const consequences: GroupingReview['consequences'][number][] = [];
    for (const layer of document.layers) {
      const after = projected.layers.find((entry) => entry.id === layer.id);
      if (!after || !sameFields(layer, after, ['parentId', 'clipToBelow', 'adjustmentScope'])) return failed;
      // A clipped group took the clip of its layers, so they still show only on that base.
      if (groupIsClipped && plan.rootIds.includes(layer.id)) continue;
      const beforeValue = relationship(document, layer), afterValue = relationship(projected, after);
      if (!sameFields(beforeValue, afterValue)) consequences.push({ id: layer.id, path: path(layer.id),
        before: describe(beforeValue, path, layer.type === 'adjustment', id),
        after: describe(afterValue, afterPath, layer.type === 'adjustment', id) });
    }
    const actualGroup = projected.layers.find((layer) => layer.id === id)!;
    const siblings = projected.layers.filter((layer) => layer.parentId === actualGroup.parentId).reverse();
    const index = siblings.findIndex((layer) => layer.id === id);
    const destinationState = plan.parentId ? visibility(document, plan.parentId) : null;
    return { suggestedName, roots: plan.rootIds.map((rootId) => ({ id: rootId, path: path(rootId),
      descendants: getLayerAndDescendantIds(document, rootId).size - 1, ...visibility(document, rootId) })),
    destination: actualGroup.parentId ? afterPath(actualGroup.parentId) : COPY.root,
    destinationHidden: destinationState?.hidden ?? false, destinationCollapsed: destinationState?.collapsed ?? false,
    position: index + 1, siblings: siblings.length,
    // Neighbours share the destination, so their names alone avoid repeating its path on every line.
    above: siblings[index - 1]?.name ?? null,
    below: siblings[index + 1]?.name ?? null,
    consequences, reason: null };
  } catch { return failed; }
}

/** Compare against the actual new ID without allocating an ID or retaining a projected document. */
export function groupingSuccessorMatches(before: Document, after: Document, selectedIds: readonly string[], name: string): boolean {
  const plan = planLayerGrouping(before, selectedIds);
  const group = after.layers.find((layer) => layer.id === after.activeLayerId);
  if (!plan || !group || group.type !== 'group' || before.layers.some((layer) => layer.id === group.id)
    || after.layers.length !== before.layers.length + 1 || after.revision !== before.revision + 1) return false;
  const expectedGroup = createGroupLayer({ id: group.id, name: name.trim() || layerName(before, 'Group'),
    width: before.width, height: before.height, parentId: plan.parentId });
  if (!sameFields(expectedGroup, group, ['offset', 'size', 'sourceSize', 'effects', 'styles', 'clipToBelow'])
    || !sameFields(expectedGroup.offset, group.offset) || !sameFields(expectedGroup.size, group.size)
    || !sameFields(expectedGroup.sourceSize, group.sourceSize) || group.effects.length !== 0 || group.styles.length !== 0) return false;
  // The projection itself decides whether the group takes its layers' clip.
  const expected = projectLayerGrouping(before, plan, { ...group, clipToBelow: false });
  return sameFields(expected, after, ['layers']) && expected.layers.every((layer, index) => {
    const actual = after.layers[index];
    return actual !== undefined && sameFields(layer, actual);
  });
}
