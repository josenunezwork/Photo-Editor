import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { EFFECT_COLOR_REVIEW_COPY } from '@/ui/panels/adjust/effectColorReviewCopy';
import type { EffectReviewStack } from '@/ui/panels/adjust/useEffectStackBrowser';
import { effectColorContextMatches, effectColorOwnsState, storedEffectColor, type EffectColorApplyResult, type EffectColorReviewOwner } from './effectColorReviewOwner';

function sameFields(left: object, right: object, except: readonly string[]): boolean {
  const keys = Reflect.ownKeys(left).filter((key) => typeof key !== 'string' || !except.includes(key));
  const other = Reflect.ownKeys(right).filter((key) => typeof key !== 'string' || !except.includes(key));
  return keys.length === other.length && keys.every((key) => other.includes(key)
    && Object.getOwnPropertyDescriptor(left, key)?.value === Object.getOwnPropertyDescriptor(right, key)?.value);
}

export function applyReviewedColor({ selects, setMessage, undo }: EffectReviewStack, owner: EffectColorReviewOwner, candidate: string, presented: () => boolean): EffectColorApplyResult {
  const before = useEditorStore.getState();
  const original = owner.node.deref();
  const originalLayer = findLayerById(before.document?.layers, owner.layerId);
  if (!presented() || !selects(owner.sourceId)
    || !effectColorOwnsState(owner, before) || !original || !originalLayer || !storedEffectColor(original.params[owner.parameter])
    || storedEffectColor(candidate) !== candidate) return 'refused';
  if (storedEffectColor(original.params[owner.parameter]) === candidate) return 'unchanged';
  let dispatched = false;
  let interrupted = false;
  let publishedDocument: Document | null = null;
  let publishedHistory: typeof before.history | null = null;
  const successor = (state: ReturnType<typeof useEditorStore.getState>) => {
    const document = state.document;
    const layer = findLayerById(document?.layers, owner.layerId);
    const node = layer?.effects.find((effect) => effect.id === owner.sourceId);
    return effectColorContextMatches(owner, state) && document !== null && layer !== undefined && node !== undefined && node !== original
      // updateLayer owns the single revision; executeCommand publishes History afterward.
      && document.revision === owner.revision + 1
      && node.params[owner.parameter] === candidate
      && document !== before.document && before.document !== null
      && sameFields(before.document, document, ['layers', 'revision'])
      && sameFields(originalLayer, layer, ['effects'])
      && sameFields(original, node, ['params'])
      && sameFields(original.params, node.params, [owner.parameter])
      && document.layers.length === before.document.layers.length
      && before.document.layers.every((entry, index) => entry === originalLayer ? document.layers[index] === layer : document.layers[index] === entry)
      && layer.effects.length === originalLayer.effects.length
      && originalLayer.effects.every((effect, index) => effect.id === owner.sourceId ? layer.effects[index] === node : layer.effects[index] === effect);
  };
  const available = (state: ReturnType<typeof useEditorStore.getState>) => effectColorOwnsState(owner, state)
    || (dispatched && state.document === publishedDocument && successor(state)
      && (state.history === before.history || state.history === publishedHistory));
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (next.document !== previous.document) {
      if (!dispatched || publishedDocument || previous.document !== before.document
        || previous.history !== before.history || next.history !== before.history || !successor(next)) interrupted = true;
      else publishedDocument = next.document;
    }
    if (next.history !== previous.history) {
      const command = next.history.undoStack[next.history.undoStack.length - 1];
      const retained = next.history.undoStack.length - 1;
      const offset = before.history.undoStack.length - retained;
      if (!publishedDocument || publishedHistory || previous.history !== before.history
        || previous.document !== publishedDocument || next.document !== publishedDocument
        || !command || before.history.undoStack.includes(command) || before.history.redoStack.includes(command)
        || next.history.redoStack.length !== 0 || offset < 0
        || next.history.maxDepth !== before.history.maxDepth || next.history.maxMemoryBytes !== before.history.maxMemoryBytes
        || !next.history.undoStack.every((entry, index) => index === retained || entry === before.history.undoStack[offset + index])) interrupted = true;
      else publishedHistory = next.history;
    }
    if (!available(previous) || !available(next) || !available(useEditorStore.getState()) || !presented()) interrupted = true;
  });
  let result: EffectColorApplyResult = 'unconfirmed';
  try {
    const published = undo.observeMutation(() => {
      const live = useEditorStore.getState();
      if (interrupted || !presented() || !effectColorOwnsState(owner, live)
        || !selects(owner.sourceId)) return;
      dispatched = true;
      live.setEffectParam(owner.layerId, owner.sourceId, owner.parameter, candidate);
    }, EFFECT_COLOR_REVIEW_COPY.undoLabel);
    const after = useEditorStore.getState();
    // The native command witness is installed only after document and History notifications return.
    const command = commandPublishedForDocument(after.document);
    result = !dispatched || (!interrupted && after.document === before.document && after.history === before.history
      && effectColorOwnsState(owner, after)) ? 'refused'
      : published && !interrupted && presented() && successor(after)
        && command !== null && after.history.undoStack[after.history.undoStack.length - 1] === command
        && after.document === publishedDocument && after.history === publishedHistory
        && !before.history.undoStack.includes(command) && !before.history.redoStack.includes(command) ? 'applied' : 'unconfirmed';
  } catch {
    result = dispatched ? 'unconfirmed' : 'refused';
  } finally {
    unsubscribe();
  }
  if (result !== 'applied') undo.retire();
  setMessage(EFFECT_COLOR_REVIEW_COPY[result]);
  return result;
}
