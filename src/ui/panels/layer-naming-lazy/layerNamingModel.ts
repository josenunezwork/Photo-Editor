import { flattenLayerTreeTopDown, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { LayerBatchNamingMember } from '@/state/editorStore';
import { layerMoveDestinationPath, layerMovePathPart } from '@/ui/panels/layerMoveCopy';
import { LAYER_NAMING_COPY as COPY } from './layerNamingCopy';

export interface LayerNamingRow {
  readonly id: string;
  readonly originalName: string;
  readonly path: string;
  readonly group: boolean;
  readonly hidden: boolean;
  readonly collapsed: boolean;
  readonly locked: boolean;
}
export interface LayerNamingReview {
  readonly members: readonly LayerNamingRow[];
  readonly reason: string | null;
}

function sameFields(a: object, b: object, except: readonly PropertyKey[] = []): boolean {
  const keys = Reflect.ownKeys(a);
  return keys.length === Reflect.ownKeys(b).length && keys.every((key) => Object.hasOwn(b, key)
    && (except.includes(key) || Object.is(Reflect.get(a, key), Reflect.get(b, key))));
}

/** Review includes selected descendants without applying structural selection normalization. */
export function buildLayerNamingReview(document: Document, selectedIds: readonly string[]): LayerNamingReview {
  const failed = { members: [], reason: COPY.invalid };
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const selected = new Set(selectedIds);
  if (byId.size !== document.layers.length || selected.size !== selectedIds.length || selected.size === 0
    || selectedIds.some((id) => !id.trim() || !byId.has(id))) return failed;
  const siblings = new Map<string | null, Layer[]>();
  for (const layer of document.layers) {
    const group = siblings.get(layer.parentId) ?? [];
    group.push(layer);
    siblings.set(layer.parentId, group);
  }
  const parts = new Map<string, string>();
  for (const group of siblings.values()) {
    group.forEach((layer, index) => parts.set(layer.id, layerMovePathPart(layer.name, group.length - index)));
  }
  const members: LayerNamingRow[] = [];
  // Expand only the traversal projection; row metadata comes from the original layers.
  const traversalDocument = { ...document, layers: document.layers.map((layer) =>
    layer.type === 'group' && layer.collapsed ? { ...layer, collapsed: false } : layer) };
  for (const { id } of flattenLayerTreeTopDown(traversalDocument)) {
    if (!selected.has(id)) continue;
    const layer = byId.get(id)!;
    const path = [parts.get(layer.id)!], seen = new Set([layer.id]);
    let hidden = !layer.visible, locked = layer.locked, collapsed = false, parentId = layer.parentId;
    while (parentId) {
      const parent = byId.get(parentId);
      if (!parent || parent.type !== 'group' || seen.has(parentId)) return failed;
      seen.add(parentId);
      path.unshift(parts.get(parentId)!);
      hidden ||= !parent.visible;
      locked ||= parent.locked;
      collapsed ||= parent.collapsed;
      parentId = parent.parentId;
    }
    members.push({ id: layer.id, originalName: layer.name, path: layerMoveDestinationPath(path),
      group: layer.type === 'group', hidden, collapsed, locked });
  }
  if (members.length !== selected.size) return failed;
  return { members, reason: null };
}

export function layerNamingMembers(review: LayerNamingReview, names: readonly string[]): readonly LayerBatchNamingMember[] | null {
  if (review.reason || review.members.length !== names.length || names.some((name) => !name.trim())) return null;
  return review.members.map((member, index) => ({ layerId: member.id, originalName: member.originalName,
    name: names[index] === member.originalName ? member.originalName : names[index]!.trim() }));
}

/** Confirm all document and layer fields, including members outside the naming set. */
export function layerNamingSuccessorMatches(before: Document, after: Document, members: readonly LayerBatchNamingMember[]): boolean {
  const names = new Map(members.map((member) => [member.layerId, member.name]));
  return names.size === members.length && after !== before && after.revision === before.revision + 1
    && after.layers.length === before.layers.length && sameFields(before, after, ['layers', 'revision'])
    && before.layers.every((layer, index) => {
      const next = after.layers[index];
      return next !== undefined && sameFields(layer, next, ['name']) && next.name === (names.get(layer.id) ?? layer.name);
    });
}
