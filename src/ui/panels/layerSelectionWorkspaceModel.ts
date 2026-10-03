import { setDocumentActiveLayer, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { normalizeLayerOperationIds, normalizeSelectedLayerIds } from '@/state/layerStateHelpers';
import { layerMoveDestinationPath, layerMovePathPart } from './layerMoveCopy';
import { LAYER_SELECTION_WORKSPACE_COPY, layerSelectionApplied } from './layerSelectionWorkspaceCopy';

export type LayerSelectionWorkspaceContext = Pick<ReturnType<typeof useEditorStore.getState>,
  'document' | 'documentReplacementEpoch' | 'selectedLayerIds' | 'activeLayerId' | 'activeEditTarget'>;

export interface LayerSelectionMember {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly active: boolean;
  readonly outsideFilters: boolean;
  readonly group: boolean;
  readonly descendantCount: number;
  readonly coveredBy: string | null;
}

export interface LayerSelectionProjection {
  readonly members: readonly LayerSelectionMember[];
  readonly scopeResolved: boolean;
  readonly hasSelectedGroup: boolean;
}

function ancestorIds(layer: Layer, byId: ReadonlyMap<string, Layer>): { ids: string[]; valid: boolean } {
  const seen = new Set([layer.id]);
  const ids: string[] = [];
  let parentId = layer.parentId;
  while (parentId) {
    const parent = byId.get(parentId);
    if (seen.has(parentId) || !parent || parent.type !== 'group') return { ids, valid: false };
    seen.add(parentId);
    ids.push(parentId);
    parentId = parent.parentId;
  }
  return { ids, valid: true };
}

/** Paths stop on invalid ancestry before the native structural normalizer is consulted. */
export function projectLayerSelection(
  document: Document,
  selectedLayerIds: readonly string[],
  activeLayerId: string | null,
  displayedLayerIds: ReadonlySet<string>,
  filterActive: boolean,
): LayerSelectionProjection {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const selected = new Set(selectedLayerIds);
  const siblings = new Map<string | null, Layer[]>();
  const parts = new Map<string, string>();
  for (const layer of document.layers) {
    const group = siblings.get(layer.parentId) ?? [];
    group.push(layer);
    siblings.set(layer.parentId, group);
  }
  for (const group of siblings.values()) {
    group.forEach((layer, index) => parts.set(layer.id, layerMovePathPart(layer.name, group.length - index)));
  }
  const pathFor = (layer: Layer): string => layerMoveDestinationPath([
    ...ancestorIds(layer, byId).ids.reverse().map((id) => parts.get(id) ?? ''),
    parts.get(layer.id) ?? layer.name,
  ]);
  const scopeResolved = document.layers.every((layer) => ancestorIds(layer, byId).valid);
  const roots = scopeResolved ? new Set(normalizeLayerOperationIds(document, selectedLayerIds, 'structural')) : null;
  const descendants = new Map<string, number>();
  if (scopeResolved) {
    for (const layer of document.layers) {
      for (const id of ancestorIds(layer, byId).ids) {
        if (selected.has(id)) descendants.set(id, (descendants.get(id) ?? 0) + 1);
      }
    }
  }
  const members = [...document.layers].reverse().filter((layer) => selected.has(layer.id)).map((layer) => {
    const coveringId = roots && !roots.has(layer.id)
      ? ancestorIds(layer, byId).ids.find((id) => roots.has(id))
      : undefined;
    const covering = coveringId ? byId.get(coveringId) : undefined;
    return {
      id: layer.id, name: layer.name, path: pathFor(layer), active: layer.id === activeLayerId,
      outsideFilters: filterActive && !displayedLayerIds.has(layer.id), group: layer.type === 'group',
      descendantCount: descendants.get(layer.id) ?? 0, coveredBy: covering ? pathFor(covering) : null,
    };
  });
  return { members, scopeResolved, hasSelectedGroup: members.some((member) => member.group) };
}

export type LayerSelectionRequest = { readonly kind: 'select' | 'add' } | { readonly kind: 'remove'; readonly layerId: string };
export type LayerSelectionIntent = { readonly ids: readonly string[]; readonly activeId: string } | { readonly refusal: string };

export function layerSelectionIntent(
  context: LayerSelectionWorkspaceContext,
  matches: ReadonlySet<string>,
  request: LayerSelectionRequest,
): LayerSelectionIntent {
  const document = context.document;
  if (!document) return { refusal: LAYER_SELECTION_WORKSPACE_COPY.retired };
  const requested = request.kind === 'remove'
    ? new Set(context.selectedLayerIds.filter((id) => id !== request.layerId))
    : request.kind === 'add' ? new Set([...context.selectedLayerIds, ...matches]) : new Set(matches);
  const ids = document.layers.filter((layer) => requested.has(layer.id)).map((layer) => layer.id);
  if (request.kind !== 'remove' && !document.layers.some((layer) => matches.has(layer.id))) {
    return { refusal: LAYER_SELECTION_WORKSPACE_COPY.noMatches };
  }
  if (request.kind === 'remove' && !context.selectedLayerIds.includes(request.layerId)) {
    return { refusal: LAYER_SELECTION_WORKSPACE_COPY.retired };
  }
  if (ids.length === 0) return { refusal: LAYER_SELECTION_WORKSPACE_COPY.lastMember };
  const activeId = context.activeLayerId && requested.has(context.activeLayerId) && ids.includes(context.activeLayerId)
    ? context.activeLayerId : ids[ids.length - 1]!;
  return { ids: normalizeSelectedLayerIds(document, ids, activeId), activeId };
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function layerSelectionContextIsCurrent(a: LayerSelectionWorkspaceContext, b: LayerSelectionWorkspaceContext): boolean {
  return a.document === b.document && a.documentReplacementEpoch === b.documentReplacementEpoch
    && a.activeLayerId === b.activeLayerId && sameIds(a.selectedLayerIds, b.selectedLayerIds)
    && a.activeEditTarget?.kind === b.activeEditTarget?.kind
    && a.activeEditTarget?.layerId === b.activeEditTarget?.layerId;
}

function sameDocumentFields(a: Document | null, b: Document): boolean {
  if (!a) return false;
  const keys = Object.keys(b) as Array<keyof Document>;
  return Object.keys(a).length === keys.length && keys.every((key) => a[key] === b[key]);
}

export interface LayerSelectionSettlement {
  readonly text: string;
  readonly confirmed: boolean;
  readonly context: LayerSelectionWorkspaceContext;
}

/** One native dispatch is observed after return or throw; selection never proves pixel publication. */
export function performLayerSelection(
  rendered: LayerSelectionWorkspaceContext,
  intent: LayerSelectionIntent,
  dispatch: (ids: readonly string[], activeId?: string) => void,
): LayerSelectionSettlement {
  const before = useEditorStore.getState();
  const refused = (text: string): LayerSelectionSettlement => ({ text, confirmed: false, context: before });
  if (!rendered.document || !layerSelectionContextIsCurrent(rendered, before)) return refused(LAYER_SELECTION_WORKSPACE_COPY.retired);
  if ('refusal' in intent) return refused(intent.refusal);
  const expected = setDocumentActiveLayer(rendered.document, intent.activeId);
  const changedActive = expected.activeLayerId !== rendered.document.activeLayerId;
  const undo = [...before.history.undoStack], redo = [...before.history.redoStack];
  let threw = false;
  try { dispatch(intent.ids, intent.activeId); } catch { threw = true; }
  const after = useEditorStore.getState();
  const historyUnchanged = after.history === before.history
    && after.history.undoStack.length === undo.length && after.history.undoStack.every((command, index) => command === undo[index])
    && after.history.redoStack.length === redo.length && after.history.redoStack.every((command, index) => command === redo[index]);
  const confirmed = sameDocumentFields(after.document, expected)
    && after.documentReplacementEpoch === rendered.documentReplacementEpoch
    && after.activeLayerId === intent.activeId && sameIds(after.selectedLayerIds, intent.ids)
    && after.activeEditTarget?.kind === 'layer' && after.activeEditTarget.layerId === intent.activeId
    && after.effectSoloTarget === (changedActive ? null : before.effectSoloTarget)
    && after.selectedEffectId === (changedActive ? null : before.selectedEffectId)
    && after.resourceBridge === before.resourceBridge && historyUnchanged;
  const unchanged = layerSelectionContextIsCurrent(before, after) && historyUnchanged
    && after.effectSoloTarget === before.effectSoloTarget && after.selectedEffectId === before.selectedEffectId;
  const text = confirmed
    ? threw ? unchanged ? LAYER_SELECTION_WORKSPACE_COPY.refused : LAYER_SELECTION_WORKSPACE_COPY.appliedWithFailure
      : unchanged ? LAYER_SELECTION_WORKSPACE_COPY.alreadySelected : layerSelectionApplied(after.selectedLayerIds.length)
    : unchanged ? LAYER_SELECTION_WORKSPACE_COPY.refused : LAYER_SELECTION_WORKSPACE_COPY.uncertain;
  return { text, confirmed: confirmed && !(threw && unchanged), context: after };
}
