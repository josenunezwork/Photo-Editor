import { replaceLayers, type Document } from '@/model/Document';
import { duplicateLayerNameDraft } from '@/lib/layer/layerNames';
import { layerTypeLabel } from '@/lib/layer/layerMeta';
import type { Layer } from '@/model/Layer';
import { commandPublishedForDocument, documentsSharePublishedLineage } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { expandedLayerTreeIds, operationLayerIdsForRequestedLayer, insertClonesAfterSourceAnchors } from '@/state/layerStateHelpers';
import type {
  LayerDuplicateAdmission, LayerDuplicateLiveState, LayerDuplicateObservation,
} from '@/ui/layout/menuBar/useLayerDuplicateWorkflow';

import { layerDuplicatePath } from './layerDuplicateReviewCopy';

export interface LayerDuplicateScope {
  readonly sourcePath: string;
  readonly rows: readonly { id: string; path: string; typeLabel: string; raster: boolean; mask: boolean }[];
  readonly rasters: number;
  readonly masks: number;
}

export type LayerDuplicateOutcome =
  | { readonly kind: 'published' | 'published-failure'; readonly name: string; readonly path: string;
      readonly copyId: string; readonly selectedIds: readonly string[] }
  | { readonly kind: 'unchanged'; readonly warning: string | null }
  | { readonly kind: 'uncertain' };

export type LayerDuplicateSettlementInspector = typeof inspectLayerDuplicateSettlement;

function pathReader(document: Document): (layerId: string) => string {
  const layers = new Map(document.layers.map((layer) => [layer.id, layer]));
  const counts = new Map<string | null, number>();
  const positions = new Map<string, number>();
  for (const layer of document.layers) {
    const position = (counts.get(layer.parentId) ?? 0) + 1;
    counts.set(layer.parentId, position);
    positions.set(layer.id, position);
  }
  for (const layer of document.layers) {
    positions.set(layer.id, (counts.get(layer.parentId) ?? 1) - (positions.get(layer.id) ?? 1) + 1);
  }
  return (layerId) => {
    const parts: Array<{ position: number; name: string }> = [];
    const seen = new Set<string>();
    let layer = layers.get(layerId);
    while (layer && !seen.has(layer.id)) {
      seen.add(layer.id);
      parts.push({ position: positions.get(layer.id) ?? 1, name: layer.name });
      layer = layer.parentId ? layers.get(layer.parentId) : undefined;
    }
    return layerDuplicatePath(parts.reverse());
  };
}

/** Descriptive scope never clones layers, generates IDs, or retains native resources. */
export function projectLayerDuplicateScope(admission: LayerDuplicateAdmission): LayerDuplicateScope | null {
  const document = admission.document.deref();
  if (!document || !document.layers.some((layer) => layer.id === admission.sourceId)) return null;
  const roots = operationLayerIdsForRequestedLayer(document, admission.selectedIds, admission.sourceId, 'structural', admission.includeSelection);
  const included = expandedLayerTreeIds(document, roots);
  const path = pathReader(document);
  const rows = document.layers.filter((layer) => included.has(layer.id)).map((layer) => ({
    id: layer.id, path: path(layer.id), typeLabel: layerTypeLabel(layer), raster: layer.type === 'raster', mask: layer.hasMask,
  }));
  return {
    sourcePath: path(admission.sourceId), rows,
    rasters: rows.filter((row) => row.raster).length,
    masks: rows.filter((row) => row.mask).length,
  };
}

function sameReferences<T>(first: readonly T[], second: readonly T[]): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

/** A copy's adjustments and styles are the source's entries under fresh ids, so only `id` may differ. */
function sameEntriesExceptId(expected: ReadonlyArray<{ id: string }>, actual: ReadonlyArray<{ id: string }>): boolean {
  return expected === actual || (expected.length === actual.length && expected.every((entry, index) => {
    const copy = actual[index] as unknown as Record<string, unknown>;
    const source = entry as unknown as Record<string, unknown>;
    const keys = Object.keys(source);
    return keys.length === Object.keys(copy).length && keys.every((key) => key === 'id' || source[key] === copy[key]);
  }));
}

function sameLayer(expected: Layer, actual: Layer): boolean {
  const keys = Object.keys(expected) as Array<keyof Layer>;
  return keys.length === Object.keys(actual).length && keys.every((key) => key === 'effects' || key === 'styles'
    ? sameEntriesExceptId(expected[key], actual[key])
    : expected[key] === actual[key]);
}

/** Inspect model publication independently of resource copying; no GPU success follows from this witness. */
export function inspectLayerDuplicateSettlement(
  before: LayerDuplicateLiveState,
  after: LayerDuplicateLiveState,
  undoBefore: readonly Command[],
  redoBefore: readonly Command[],
  admission: LayerDuplicateAdmission,
  observation: LayerDuplicateObservation,
  name: string,
  threw: boolean,
): LayerDuplicateOutcome {
  const source = before.document;
  const document = after.document;
  const unchanged = source === document && document?.revision === admission.revision && before.history === after.history
    && sameReferences(undoBefore, after.history.undoStack) && sameReferences(redoBefore, after.history.redoStack)
    && before.activeLayerId === after.activeLayerId && document?.activeLayerId === admission.sourceId
    && before.activeEditTarget?.kind === after.activeEditTarget?.kind
    && before.activeEditTarget?.layerId === after.activeEditTarget?.layerId
    && sameReferences(admission.selectedIds, after.selectedLayerIds);
  if (unchanged && !threw && !observation.departed && !observation.diverged) {
    const warning = after.documentByteAdmissionWarning;
    return { kind: 'unchanged', warning: warning && warning.id > observation.warningId
      ? warning.message : observation.warning };
  }
  if (!source || !document || source === document) return { kind: 'uncertain' };
  const command = commandPublishedForDocument(document);
  if (!command || undoBefore.includes(command) || redoBefore.includes(command)
    || after.history.undoStack.at(-1) !== command || after.history.redoStack.length !== 0
    || after.history.maxDepth !== before.history.maxDepth || after.history.maxMemoryBytes !== before.history.maxMemoryBytes
    || !documentsSharePublishedLineage(source, document)) return { kind: 'uncertain' };
  const retained = after.history.undoStack.slice(0, -1);
  if (retained.length > undoBefore.length
    || !sameReferences(retained, undoBefore.slice(undoBefore.length - retained.length))) return { kind: 'uncertain' };

  const sourceIds = new Set(source.layers.map((layer) => layer.id));
  const roots = operationLayerIdsForRequestedLayer(source, admission.selectedIds, admission.sourceId, 'structural', admission.includeSelection);
  const forestIds = expandedLayerTreeIds(source, roots);
  const forest = source.layers.filter((layer) => forestIds.has(layer.id));
  const copies = document.layers.filter((layer) => !sourceIds.has(layer.id));
  if (copies.length !== forest.length || new Set(document.layers.map((layer) => layer.id)).size !== document.layers.length
    || document.layers.length !== source.layers.length + forest.length) return { kind: 'uncertain' };
  const idMap = new Map(forest.map((layer, index) => [layer.id, copies[index].id]));
  const copyId = idMap.get(admission.sourceId);
  if (!copyId || document.activeLayerId !== copyId || after.activeLayerId !== copyId) return { kind: 'uncertain' };
  const nameLayers = [...source.layers];
  const expectedCopies = forest.map((layer): Layer => {
    const copyName = roots.includes(layer.id)
      ? layer.id === admission.sourceId ? name.trim() : duplicateLayerNameDraft(nameLayers, layer) : layer.name;
    if (roots.includes(layer.id)) nameLayers.push({ ...layer, name: copyName });
    return {
      ...layer, id: idMap.get(layer.id) ?? layer.id,
      parentId: layer.parentId ? idMap.get(layer.parentId) ?? layer.parentId : null,
      name: copyName,
    };
  });
  // Reuse pure placement/normalization with the actual new IDs, never cloneLayerForest's ID generator.
  const expected = replaceLayers(source,
    insertClonesAfterSourceAnchors(source, roots, expectedCopies, idMap), copyId);
  if (expected.layers.some((layer, index) => !document.layers[index] || !sameLayer(layer, document.layers[index]))) {
    return { kind: 'uncertain' };
  }
  const documentKeys = Object.keys(expected) as Array<keyof Document>;
  if (documentKeys.length !== Object.keys(document).length
    || documentKeys.some((key) => key !== 'layers' && expected[key] !== document[key])) return { kind: 'uncertain' };
  const selected = new Set(admission.selectedIds.map((id) => idMap.get(id)).filter((id): id is string => !!id));
  selected.add(copyId);
  const selectedIds = copies.filter((layer) => selected.has(layer.id)).map((layer) => layer.id);
  const expectedEdit = { kind: admission.editTarget?.kind ?? 'layer', layerId: copyId };
  if (!sameReferences(selectedIds, after.selectedLayerIds)
    || expectedEdit?.kind !== after.activeEditTarget?.kind
    || expectedEdit?.layerId !== after.activeEditTarget?.layerId) return { kind: 'uncertain' };
  const root = document.layers.find((layer) => layer.id === copyId);
  if (!root) return { kind: 'uncertain' };
  return {
    kind: threw || observation.departed || observation.diverged ? 'published-failure' : 'published',
    name: root.name, path: pathReader(document)(root.id), copyId, selectedIds,
  };
}
