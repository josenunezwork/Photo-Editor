import { updateLayer, type Document } from '@/model/Document';
import type { AdjustmentScope, Layer } from '@/model/Layer';
import { canLayerClipToBelow, clippingBaseForLayer } from '@/model/LayerClipping';
import { arrowText } from '@/lib/shell/copyFormat';
import { LAYER_CLIPPING_REVIEW_COPY as COPY } from './layerClippingReviewCopy';

export type ClippingChoice = 'clip' | 'release' | AdjustmentScope;
export interface ClippingRelationship {
  readonly clipped: boolean;
  readonly baseId: string | null;
  readonly scope: AdjustmentScope;
}
export interface ClippingRow {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly shortened: boolean;
  readonly ordinal: number;
  readonly parentId: string | null;
  readonly type: Layer['type'];
  readonly hidden: boolean;
  readonly collapsed: boolean;
  readonly inheritedHidden: boolean;
  readonly inheritedCollapsed: boolean;
  readonly locked: boolean;
  readonly selectable: boolean;
  readonly before: ClippingRelationship;
  readonly after: ClippingRelationship;
}
export interface ClippingReview {
  readonly activeId: string;
  readonly targetId: string;
  readonly choice: ClippingChoice | null;
  readonly rows: readonly ClippingRow[];
  readonly reason: string | null;
  readonly changedCount: number;
  readonly proposalComplete: boolean;
}

const MAX_ROWS = 64;

/** All fields except explicitly permitted metadata retain native identity, including document guides. */
export function identicalFields<T extends object>(before: T, after: T, changed: readonly (keyof T)[]): boolean {
  const keys = Reflect.ownKeys(before);
  return keys.length === Reflect.ownKeys(after).length && keys.every((key) => {
    if (!Object.hasOwn(after, key)) return false;
    return changed.includes(key as keyof T) || Object.is(Reflect.get(before, key), Reflect.get(after, key));
  });
}

function indexed(document: Document): Map<string, Layer> | null {
  const byId = new Map<string, Layer>();
  for (const layer of document.layers) {
    if (!layer.id || layer.id.length > 256 || byId.has(layer.id)) return null;
    byId.set(layer.id, layer);
  }
  for (const layer of document.layers) {
    const seen = new Set<string>([layer.id]);
    let parentId = layer.parentId;
    while (parentId !== null) {
      const parent = byId.get(parentId);
      if (!parent || parent.type !== 'group' || seen.has(parentId)) return null;
      seen.add(parentId);
      parentId = parent.parentId;
    }
    if (layer.clipToBelow && !clippingBaseForLayer(document.layers, layer.id)) return null;
    if (layer.type === 'adjustment' && !['backdrop', 'group', 'clipping-base'].includes(layer.adjustmentScope)) return null;
    if (layer.type === 'adjustment' && ((layer.adjustmentScope === 'clipping-base') !== layer.clipToBelow
      || (layer.adjustmentScope === 'group' && !layer.parentId))) return null;
  }
  return byId;
}

/** Include the whole target run and preceding run, so creating clipping cannot conceal a base merge. */
function neighborhood(document: Document, targetId: string): Set<string> {
  const target = document.layers.find((layer) => layer.id === targetId);
  if (!target) return new Set();
  const siblings = document.layers.filter((layer) => layer.parentId === target.parentId);
  let start = siblings.findIndex((layer) => layer.id === targetId);
  while (start > 0 && siblings[start]!.clipToBelow) start -= 1;
  let end = start + 1;
  while (end < siblings.length && siblings[end]!.clipToBelow) end += 1;
  if (start > 0) {
    start -= 1;
    while (start > 0 && siblings[start]!.clipToBelow) start -= 1;
  }
  return new Set(siblings.slice(start, end).map((layer) => layer.id));
}

function addContext(ids: Set<string>, document: Document, byId: ReadonlyMap<string, Layer>): void {
  for (const id of ids) {
    const layer = byId.get(id);
    if (!layer) continue;
    if (layer.parentId) ids.add(layer.parentId);
    const base = clippingBaseForLayer(document.layers, id);
    if (base) ids.add(base.id);
    if (ids.size > MAX_ROWS) return;
  }
}

function relationship(document: Document, layer: Layer): ClippingRelationship {
  return { clipped: layer.clipToBelow, baseId: clippingBaseForLayer(document.layers, layer.id)?.id ?? null, scope: layer.adjustmentScope };
}

export function relationshipsEqual(before: ClippingRelationship, after: ClippingRelationship): boolean {
  return before.clipped === after.clipped && before.baseId === after.baseId && before.scope === after.scope;
}

function project(document: Document, targetId: string, choice: ClippingChoice): Document | null {
  const layer = document.layers.find((entry) => entry.id === targetId);
  if (!layer) return null;
  const scope = choice === 'clip' ? 'clipping-base' : choice === 'release' ? 'backdrop' : choice;
  const clipToBelow = scope === 'clipping-base';
  if (layer.type !== 'adjustment' && choice !== 'clip' && choice !== 'release') return null;
  if (layer.type === 'adjustment' && (choice === 'clip' || choice === 'release')) return null;
  if (clipToBelow && !canLayerClipToBelow(document.layers, targetId)) return null;
  if (scope === 'group' && !document.layers.some((entry) => entry.id === layer.parentId && entry.type === 'group')) return null;
  const adjustmentScope = layer.type === 'adjustment' ? scope : 'backdrop';
  if (layer.clipToBelow === clipToBelow && (layer.type !== 'adjustment' || layer.adjustmentScope === adjustmentScope)) return document;
  return updateLayer(document, targetId, (current) => ({ ...current, clipToBelow, adjustmentScope }));
}

function row(document: Document, after: Document, layer: Layer, byId: ReadonlyMap<string, Layer>, selectable: boolean): ClippingRow {
  const parts: string[] = [];
  let shortened = false, inheritedHidden = false, inheritedCollapsed = false, locked = layer.locked;
  let cursor: Layer | undefined = layer;
  while (cursor) {
    const name = cursor.name.length > 96 ? cursor.name.slice(0, 95) + '…' : cursor.name;
    shortened ||= name !== cursor.name;
    parts.unshift(name);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    if (cursor) { inheritedHidden ||= !cursor.visible; inheritedCollapsed ||= cursor.collapsed; locked ||= cursor.locked; }
  }
  let path = parts.reduce((value, part) => value ? arrowText(value, part) : part, '');
  if (path.length > 320) { path = '…' + path.slice(-319); shortened = true; }
  return {
    id: layer.id, name: layer.name.length > 96 ? layer.name.slice(0, 95) + '…' : layer.name,
    path, shortened, ordinal: document.layers.indexOf(layer) + 1, parentId: layer.parentId, type: layer.type,
    hidden: !layer.visible, collapsed: layer.type === 'group' && layer.collapsed,
    inheritedHidden, inheritedCollapsed, locked, selectable,
    before: relationship(document, layer), after: relationship(after, after.layers.find((entry) => entry.id === layer.id)!),
  };
}

export function buildClippingReview(document: Document, activeId: string, targetId = activeId, choice: ClippingChoice | null = null): ClippingReview {
  try { return buildReview(document, activeId, targetId, choice); } catch {
    return { activeId, targetId, choice, rows: [], reason: COPY.invalid, changedCount: 0, proposalComplete: false };
  }
}

function buildReview(document: Document, activeId: string, targetId: string, choice: ClippingChoice | null): ClippingReview {
  const fail = (reason: string): ClippingReview => {
    const baseline = choice ? buildClippingReview(document, activeId, targetId) : null;
    return { activeId, targetId, choice, rows: baseline?.rows ?? [], reason, changedCount: 0, proposalComplete: false };
  };
  const byId = indexed(document);
  if (!byId || !byId.has(activeId)) return fail(COPY.invalid);
  const original = neighborhood(document, activeId);
  if (!original.has(targetId)) return fail(COPY.invalid);
  const target = byId.get(targetId)!;
  const after = choice ? project(document, targetId, choice) : document;
  if (!after) return fail(choice === 'group' ? COPY.noGroup : COPY.noBase);
  const afterIndex = indexed(after);
  if (!afterIndex) return fail(COPY.invalid);
  const complete = new Set([...original, ...neighborhood(document, targetId), ...neighborhood(after, targetId)]);
  addContext(complete, document, byId);
  addContext(complete, after, afterIndex);
  if (complete.size > MAX_ROWS) return fail(COPY.overLimit);
  if (!identicalFields(document, after, ['layers', 'revision']) || after.layers.length !== document.layers.length) return fail(COPY.outside);
  for (let index = 0; index < document.layers.length; index += 1) {
    const beforeLayer = document.layers[index]!, afterLayer = after.layers[index]!;
    if (beforeLayer.id !== afterLayer.id) return fail(COPY.outside);
    const permitted = complete.has(beforeLayer.id) ? ['clipToBelow', 'adjustmentScope'] as const : [];
    if (!identicalFields(beforeLayer, afterLayer, permitted)
      || (!complete.has(beforeLayer.id) && !relationshipsEqual(relationship(document, beforeLayer), relationship(after, afterLayer)))) return fail(COPY.outside);
  }
  const rows = document.layers.filter((layer) => complete.has(layer.id)).map((layer) => row(document, after, layer, byId, original.has(layer.id)));
  return { activeId, targetId, choice, rows, proposalComplete: true, reason: rows.find((entry) => entry.id === target.id)?.locked ? COPY.locked : null,
    changedCount: rows.filter((entry) => !relationshipsEqual(entry.before, entry.after)).length };
}

export function clippingReviewsEqual(before: ClippingReview, after: ClippingReview): boolean {
  return before.activeId === after.activeId && before.targetId === after.targetId && before.choice === after.choice
    && before.reason === after.reason && before.proposalComplete === after.proposalComplete
    && before.changedCount === after.changedCount && before.rows.length === after.rows.length
    && before.rows.every((entry, index) => {
      const other = after.rows[index];
      return other !== undefined && identicalFields(entry, other, ['before', 'after'])
        && relationshipsEqual(entry.before, other.before) && relationshipsEqual(entry.after, other.after);
    });
}

/** Compare the complete native successor transiently; no projected document escapes settlement. */
export function clippingSuccessorMatches(before: Document, after: Document, review: ClippingReview): boolean {
  if (!review.choice || review.reason || review.changedCount === 0) return false;
  const expected = project(before, review.targetId, review.choice);
  if (!expected || expected === before || after.revision !== before.revision + 1
    || !identicalFields(expected, after, ['layers']) || after.layers.length !== expected.layers.length) return false;
  return after.layers.every((layer, index) => identicalFields(expected.layers[index]!, layer, []))
    && review.rows.every((entry) => {
      const layer = after.layers.find((candidate) => candidate.id === entry.id);
      return layer !== undefined && relationshipsEqual(entry.after, relationship(after, layer));
    })
    && clippingReviewsEqual(review, buildClippingReview(before, review.activeId, review.targetId, review.choice));
}
