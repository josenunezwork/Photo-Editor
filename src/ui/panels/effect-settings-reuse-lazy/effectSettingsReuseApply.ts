import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { setEffectParamValue } from '@/state/effectStateHelpers';
import { ownsEffectDraft, type ActiveEffectDraft } from '@/state/effectDraft';
import { reuseContextMatches, reuseOwnsState, sameReuseFields,
  type EffectSettingsReuseResult, type EffectSettingsReuseState, type EffectSettingsReuseOwner,
} from '@/ui/panels/properties/effectSettingsReuseOwner';
import { captureReuseValues, reusePatch, reuseSourceCurrent, reuseValueEqual, reuseValuesEqual,
  type ReuseRequest, type ReuseValues } from './effectSettingsReuseModel';

export type EffectSettingsReuseApply = (owner: EffectSettingsReuseOwner, request: ReuseRequest, presented: () => boolean) => EffectSettingsReuseResult;

function ownedDraft(state: EffectSettingsReuseState, owner: EffectSettingsReuseOwner, before: Document): ActiveEffectDraft | null {
  const draft = state.effectDraft;
  return draft?.phase === 'active' && draft.version === 1 && draft.kind === 'param'
    && draft.layerId === owner.layerId && draft.nodeId === owner.sourceId && draft.before === before
    && draft.positiveRevisionFloor === owner.revision && ownsEffectDraft(draft, state)
    && draft.beforeSelectedLayerIds.length === owner.selectedLayers.deref()?.length
    && draft.beforeSelectedLayerIds.every((id, index) => id === owner.selectedLayers.deref()?.[index]) ? draft : null;
}

function historySuccessor(before: EffectSettingsReuseState['history'], after: EffectSettingsReuseState['history']): boolean {
  const command = after.undoStack[after.undoStack.length - 1];
  const retained = after.undoStack.length - 1;
  const offset = before.undoStack.length - retained;
  return after !== before && command !== undefined && !before.undoStack.includes(command) && !before.redoStack.includes(command)
    && after.redoStack.length === 0 && offset >= 0 && after.maxDepth === before.maxDepth && after.maxMemoryBytes === before.maxMemoryBytes
    && after.undoStack.every((entry, index) => index === retained || entry === before.undoStack[offset + index]);
}

function exactParameterSuccessor(a: Document, b: Document, owner: EffectSettingsReuseOwner,
  field: string, recipe: ReuseValues): boolean {
  const layer = findLayerById(a.layers, owner.layerId);
  const changed = findLayerById(b.layers, owner.layerId);
  const node = layer?.effects.find((entry) => entry.id === owner.sourceId);
  const updated = changed?.effects.find((entry) => entry.id === owner.sourceId);
  const values = updated && captureReuseValues(updated);
  return a !== b && layer !== undefined && changed !== undefined && changed !== layer
    && node !== undefined && updated !== undefined && node !== updated && values !== undefined && values !== null
    && reuseValuesEqual(values, recipe) && sameReuseFields(a, b, ['layers', 'revision'])
    && sameReuseFields(layer, changed, ['effects']) && sameReuseFields(node, updated, ['params'])
    && sameReuseFields(node.params, updated.params, [field])
    && a.layers.length === b.layers.length && a.layers.every((entry, index) => b.layers[index] === (entry === layer ? changed : entry))
    && layer.effects.length === changed.effects.length
    && layer.effects.every((entry, index) => changed.effects[index] === (entry === node ? updated : entry));
}

function previewSuccessor(before: EffectSettingsReuseState, next: EffectSettingsReuseState,
  owner: EffectSettingsReuseOwner, source: Document, field: string, recipe: ReuseValues): boolean {
  const a = before.document;
  const b = next.document;
  const draft = ownedDraft(before, owner, source);
  const successor = ownedDraft(next, owner, source);
  return a !== null && b !== null && isTransientRenderRevision(b.revision) && b.revision !== a.revision
    && draft !== null && successor !== null && successor !== draft && successor.token === draft.token
    && sameReuseFields(draft, successor, ['document', 'history', 'selectedLayerIds', 'activeEditTarget'])
    && next.history === before.history && exactParameterSuccessor(a, b, owner, field, recipe);
}

/** The pure native projection exposes normalization and resource pruning before any draft is opened. */
function preservesNativeProjection(source: Document, owner: EffectSettingsReuseOwner, original: ReuseValues,
  values: ReuseValues, fields: readonly string[]): boolean {
  let document = source;
  let recipe = { ...original };
  for (const field of fields) {
    if (reuseValueEqual(values[field], original[field])) continue;
    const value = values[field];
    const next = setEffectParamValue(document, owner.layerId, owner.sourceId, field, Array.isArray(value) ? [...value] : value);
    recipe = { ...recipe, [field]: value };
    if (!exactParameterSuccessor(document, next, owner, field, recipe)) return false;
    document = next;
  }
  return true;
}

/** Every preview is observable. Exact previous/notified/live ownership, not final values alone, proves the one native edit. */
export const applyEffectSettingsReuse: EffectSettingsReuseApply = (owner, request, presented) => {
  const before = useEditorStore.getState();
  const source = before.document;
  const targetNode = owner.node.deref();
  const chosenNode = request.source.node.deref();
  const original = targetNode && captureReuseValues(targetNode);
  const chosen = chosenNode && captureReuseValues(chosenNode);
  if (!source || !presented() || !reuseOwnsState(owner, before) || !original || !chosen
    || !reuseSourceCurrent(request.source, source, owner.type)
    || (request.source.layerId === owner.layerId && request.source.nodeId === owner.sourceId)
    || !reuseValuesEqual(original, request.original) || !reuseValuesEqual(chosen, request.values)) return 'refused';
  const values = reusePatch(request);
  if (!values) return 'refused';
  if (reuseValuesEqual(original, values)) return 'unchanged';

  let observed = before;
  let interrupted = false;
  let enteredNative = false;
  let transition: ((previous: EffectSettingsReuseState, next: EffectSettingsReuseState) => boolean) | null = null;
  let transitions = 0;
  const stable = (previous: EffectSettingsReuseState, next: EffectSettingsReuseState) => previous.document === next.document
    && previous.history === next.history && previous.effectDraft === next.effectDraft
    && previous.selectedLayerIds === next.selectedLayerIds && previous.activeEditTarget === next.activeEditTarget;
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (previous !== observed || useEditorStore.getState() !== next || !presented()
      || !reuseContextMatches(owner, previous) || !reuseContextMatches(owner, next)) interrupted = true;
    if (!stable(previous, next)) {
      if (!transition || transitions !== 0 || !transition(previous, next)) interrupted = true;
      transitions += 1;
    }
    observed = next;
  });
  const ready = () => !interrupted && presented() && observed === useEditorStore.getState() && reuseContextMatches(owner, observed);
  try {
    if (!ready() || !reuseOwnsState(owner, observed)
      || !preservesNativeProjection(source, owner, original, values, request.fields)
      || !ready() || !reuseOwnsState(owner, observed)) return 'refused';
    transition = (previous, next) => previous.document === source && previous.history === before.history && previous.effectDraft === null
      && next.document === source && next.history === before.history
      && next.selectedLayerIds === previous.selectedLayerIds && next.activeEditTarget === previous.activeEditTarget
      && ownedDraft(next, owner, source) !== null;
    enteredNative = true;
    const begun = before.beginEffectParamChange(owner.layerId, owner.sourceId, 'param');
    if (begun.status !== 'started' && transitions === 0 && ready() && reuseOwnsState(owner, observed)) return 'refused';
    if (begun.status !== 'started' || transitions !== 1 || !ready()
      || observed.effectDraft?.token !== begun.token || !ownedDraft(observed, owner, source)) return 'unconfirmed';
    const token = begun.token;
    let recipe = { ...original };
    for (const field of request.fields) {
      if (reuseValueEqual(values[field], original[field])) continue;
      if (!ready() || observed.effectDraft?.token !== token || !ownedDraft(observed, owner, source)) return 'unconfirmed';
      recipe = { ...recipe, [field]: values[field] };
      const expected = recipe;
      const predecessor = observed;
      transitions = 0;
      transition = (previous, next) => previous === predecessor && previewSuccessor(previous, next, owner, source, field, expected);
      const value = values[field];
      const result = before.previewEffectParam(token, field, Array.isArray(value) ? [...value] : value);
      if (result.status !== 'previewed' || transitions !== 1 || !ready()
        || observed.effectDraft?.token !== token || !ownedDraft(observed, owner, source)) return 'unconfirmed';
    }
    if (!ready()) return 'unconfirmed';
    const predecessor = observed;
    transitions = 0;
    transition = (previous, next) => previous === predecessor && previous.document !== null
      && previous.effectDraft?.token === token && ownedDraft(previous, owner, source) !== null
      && next.effectDraft === null && next.document !== null && next.document !== previous.document
      && next.document.revision === owner.revision + 1
      && sameReuseFields(previous.document, next.document, ['revision'])
      && previous.history === before.history && historySuccessor(before.history, next.history);
    const committed = before.commitEffectParamChange(token);
    transition = null;
    const after = useEditorStore.getState();
    const command = commandPublishedForDocument(after.document);
    return committed.status === 'committed' && committed.undoReady === true && transitions === 1 && ready()
      && after.effectDraft === null && after.document?.revision === owner.revision + 1
      && command !== null && after.history.undoStack[after.history.undoStack.length - 1] === command
      && !before.history.undoStack.includes(command) && !before.history.redoStack.includes(command) ? 'applied' : 'unconfirmed';
  } catch {
    return enteredNative ? 'unconfirmed' : 'refused';
  } finally {
    unsubscribe();
  }
};
