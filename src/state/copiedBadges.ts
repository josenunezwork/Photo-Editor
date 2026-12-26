import type { Document } from '@/model/Document';
import { activeLayerOf, findLayerById } from '@/model/Layer';
import { shapeWithWords, wholeShapeWithWords } from '@/model/shapeWithWords';
import { isSizeLineShape } from '@/model/sizeLineIdentity';

import { operationLayerIdsForRequestedLayer } from './layerStateHelpers';

type BadgeCopies = typeof import('./badgeCopies');

let code: BadgeCopies | null = null;
let loading: Promise<void> | null = null;

/** What gives a copied badge its place and its number; null until it is loaded, and a copy is then a plain one. */
export const badgeCopies = (): BadgeCopies | null => code;

export function loadBadgeCopies(): Promise<void> {
  return loading ??= import('./badgeCopies').then((loaded) => { code = loaded; }, () => { loading = null; });
}

const isBadge = (document: Document, id: string): boolean => {
  const layer = findLayerById(document.layers, id);
  if (layer?.type !== 'group' || wholeShapeWithWords(document, layer) === null) return false;
  const half = document.layers.find(({ parentId, vector }) => vector && parentId === layer.id);
  return Boolean(half && shapeWithWords(document, half) && !isSizeLineShape(half));
};

export const anyBadge = (document: Document, ids: readonly string[]): boolean => ids.some((id) => isBadge(document, id));

/** The badges a duplicate would copy; null when something else is chosen too. */
export function chosenBadges({ document, selectedLayerIds }: { readonly document: Document | null; readonly selectedLayerIds: readonly string[] }, includeSelection: boolean): readonly string[] | null {
  const active = activeLayerOf(document);
  if (!document || !active) return null;
  const ids = operationLayerIdsForRequestedLayer(document, selectedLayerIds, active.id, 'structural', includeSelection);
  return ids.length > 0 && ids.every((id) => isBadge(document, id)) ? ids : null;
}
