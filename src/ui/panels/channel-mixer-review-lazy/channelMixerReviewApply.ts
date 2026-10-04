import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { ownsEffectDraft, type ActiveEffectDraft } from '@/state/effectDraft';
import { authoredChannelMixerWeight, captureChannelMixerRecipe, CHANNEL_MIXER_FIELDS, CHANNEL_MIXER_WEIGHTS,
  channelMixerContextMatches, channelMixerOwnsState, channelMixerRecipesEqual, sameChannelMixerFields,
  type ChannelMixerApplyResult, type ChannelMixerEditorState, type ChannelMixerRecipe, type ChannelMixerReviewOwner,
} from '@/ui/panels/properties/channelMixerReviewOwner';

export type ChannelMixerApply = (owner: ChannelMixerReviewOwner, candidate: ChannelMixerRecipe, presented: () => boolean) => ChannelMixerApplyResult;

function ownedDraft(state: ChannelMixerEditorState, owner: ChannelMixerReviewOwner, before: Document): ActiveEffectDraft | null {
  const draft = state.effectDraft;
  return draft?.phase === 'active' && draft.version === 1 && draft.kind === 'param'
    && draft.layerId === owner.layerId && draft.nodeId === owner.sourceId && draft.before === before
    && draft.positiveRevisionFloor === owner.revision && ownsEffectDraft(draft, state)
    && draft.beforeSelectedLayerIds.length === owner.selectedLayers.deref()?.length
    && draft.beforeSelectedLayerIds.every((id, index) => id === owner.selectedLayers.deref()?.[index]) ? draft : null;
}

function historySuccessor(before: ChannelMixerEditorState['history'], after: ChannelMixerEditorState['history']): boolean {
  const command = after.undoStack[after.undoStack.length - 1];
  const retained = after.undoStack.length - 1;
  const offset = before.undoStack.length - retained;
  return after !== before && command !== undefined && !before.undoStack.includes(command) && !before.redoStack.includes(command)
    && after.redoStack.length === 0 && offset >= 0 && after.maxDepth === before.maxDepth && after.maxMemoryBytes === before.maxMemoryBytes
    && after.undoStack.every((entry, index) => index === retained || entry === before.undoStack[offset + index]);
}

function previewSuccessor(before: ChannelMixerEditorState, next: ChannelMixerEditorState,
  owner: ChannelMixerReviewOwner, source: Document, field: typeof CHANNEL_MIXER_FIELDS[number], recipe: ChannelMixerRecipe): boolean {
  const a = before.document;
  const b = next.document;
  const layer = findLayerById(a?.layers, owner.layerId);
  const changed = findLayerById(b?.layers, owner.layerId);
  const node = layer?.effects.find((entry) => entry.id === owner.sourceId);
  const updated = changed?.effects.find((entry) => entry.id === owner.sourceId);
  const draft = ownedDraft(before, owner, source);
  const successor = ownedDraft(next, owner, source);
  const values = updated && captureChannelMixerRecipe(updated.params);
  return a !== null && b !== null && a !== b && isTransientRenderRevision(b.revision) && b.revision !== a.revision
    && draft !== null && successor !== null && successor !== draft && successor.token === draft.token
    && sameChannelMixerFields(draft, successor, ['document', 'history', 'selectedLayerIds', 'activeEditTarget'])
    && next.history === before.history && layer !== undefined && changed !== undefined && changed !== layer
    && node !== undefined && updated !== undefined && node !== updated && values !== undefined && values !== null
    && channelMixerRecipesEqual(values, recipe) && sameChannelMixerFields(a, b, ['layers', 'revision'])
    && sameChannelMixerFields(layer, changed, ['effects']) && sameChannelMixerFields(node, updated, ['params'])
    && sameChannelMixerFields(node.params, updated.params, [field])
    && a.layers.length === b.layers.length && a.layers.every((entry, index) => b.layers[index] === (entry === layer ? changed : entry))
    && layer.effects.length === changed.effects.length
    && layer.effects.every((entry, index) => changed.effects[index] === (entry === node ? updated : entry));
}

/** Every preview is observable. Exact previous/notified/live ownership, not final values alone, proves the one native edit. */
export const applyChannelMixerReview: ChannelMixerApply = (owner, candidate, presented) => {
  const before = useEditorStore.getState();
  const source = before.document;
  const values = captureChannelMixerRecipe(candidate);
  if (!source || !presented() || !channelMixerOwnsState(owner, before) || !values
    || !sameChannelMixerFields(values, candidate)
    || !CHANNEL_MIXER_WEIGHTS.every((field) => authoredChannelMixerWeight(field, values[field], owner.original[field]))) return 'refused';
  if (channelMixerRecipesEqual(owner.original, values)) return 'unchanged';

  let observed = before;
  let interrupted = false;
  let enteredNative = false;
  let transition: ((previous: ChannelMixerEditorState, next: ChannelMixerEditorState) => boolean) | null = null;
  let transitions = 0;
  const stable = (previous: ChannelMixerEditorState, next: ChannelMixerEditorState) => previous.document === next.document
    && previous.history === next.history && previous.effectDraft === next.effectDraft
    && previous.selectedLayerIds === next.selectedLayerIds && previous.activeEditTarget === next.activeEditTarget;
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (previous !== observed || useEditorStore.getState() !== next || !presented()
      || !channelMixerContextMatches(owner, previous) || !channelMixerContextMatches(owner, next)) interrupted = true;
    if (!stable(previous, next)) {
      if (!transition || transitions !== 0 || !transition(previous, next)) interrupted = true;
      transitions += 1;
    }
    observed = next;
  });
  const ready = () => !interrupted && presented() && observed === useEditorStore.getState() && channelMixerContextMatches(owner, observed);
  try {
    if (!ready() || !channelMixerOwnsState(owner, observed)) return 'refused';
    transition = (previous, next) => previous.document === source && previous.history === before.history && previous.effectDraft === null
      && next.document === source && next.history === before.history
      && next.selectedLayerIds === previous.selectedLayerIds && next.activeEditTarget === previous.activeEditTarget
      && ownedDraft(next, owner, source) !== null;
    enteredNative = true;
    const begun = before.beginEffectParamChange(owner.layerId, owner.sourceId, 'param');
    if (begun.status !== 'started' && transitions === 0 && ready() && channelMixerOwnsState(owner, observed)) return 'refused';
    if (begun.status !== 'started' || transitions !== 1 || !ready()
      || observed.effectDraft?.token !== begun.token || !ownedDraft(observed, owner, source)) return 'unconfirmed';
    const token = begun.token;
    let recipe = { ...owner.original };
    for (const field of CHANNEL_MIXER_FIELDS) {
      if (Object.is(values[field], owner.original[field])) continue;
      if (!ready() || observed.effectDraft?.token !== token || !ownedDraft(observed, owner, source)) return 'unconfirmed';
      recipe = { ...recipe, [field]: values[field] };
      const expected = recipe;
      const predecessor = observed;
      transitions = 0;
      transition = (previous, next) => previous === predecessor && previewSuccessor(previous, next, owner, source, field, expected);
      const result = before.previewEffectParam(token, field, values[field]);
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
      && sameChannelMixerFields(previous.document, next.document, ['revision'])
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
