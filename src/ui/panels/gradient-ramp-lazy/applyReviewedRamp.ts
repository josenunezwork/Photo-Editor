import type { GradientRamp } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { GRADIENT_RAMP_REVIEW_COPY } from '@/ui/panels/adjust/gradientRampReviewCopy';
import type { EffectReviewStack } from '@/ui/panels/adjust/useEffectStackBrowser';
import { boundedGradientRamp, gradientRampContextMatches, gradientRampOwnsState, gradientRampsEqual, type GradientRampApplyResult, type GradientRampReviewOwner } from './gradientRampReviewOwner';

export function applyReviewedRamp({ selects, setMessage, undo }: EffectReviewStack, owner: GradientRampReviewOwner, candidate: GradientRamp, presented: () => boolean): GradientRampApplyResult {
  const before = useEditorStore.getState();
  const original = owner.node.deref();
  const originalLayer = findLayerById(before.document?.layers, owner.layerId);
  if (!presented() || !selects(owner.sourceId)
    || !gradientRampOwnsState(owner, before) || !original || !originalLayer || !boundedGradientRamp(original.params.gradient)
    || !boundedGradientRamp(candidate)) return 'refused';
  if (gradientRampsEqual(original.params.gradient, candidate)) return 'unchanged';
  let dispatched = false;
  let interrupted = false;
  let publishedDocument: Document | null = null;
  let publishedHistory: typeof before.history | null = null;
  const successor = (state: ReturnType<typeof useEditorStore.getState>) => {
    const layer = findLayerById(state.document?.layers, owner.layerId);
    const node = layer?.effects.find((effect) => effect.id === owner.sourceId);
    return gradientRampContextMatches(owner, state) && layer !== undefined && node !== undefined && node !== original
      // updateLayer owns the single revision; executeCommand publishes History afterward.
      && state.document?.revision === owner.revision + 1
      && boundedGradientRamp(node.params.gradient) && gradientRampsEqual(node.params.gradient, candidate)
      && node.enabled === original.enabled && node.opacity === original.opacity && node.disabledReason === original.disabledReason
      && Object.keys(node.params).length === Object.keys(original.params).length
      && Object.keys(original.params).every((key) => key === 'gradient' || node.params[key] === original.params[key])
      && layer?.effects.length === originalLayer.effects.length
      && originalLayer.effects.every((effect, index) => effect.id === owner.sourceId ? layer.effects[index] === node : layer.effects[index] === effect);
  };
  const available = (state: ReturnType<typeof useEditorStore.getState>) => gradientRampOwnsState(owner, state)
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
  let result: GradientRampApplyResult = 'unconfirmed';
  try {
    const published = undo.observeMutation(() => {
      const live = useEditorStore.getState();
      if (interrupted || !presented() || !gradientRampOwnsState(owner, live)
        || !selects(owner.sourceId)) return;
      dispatched = true;
      live.setEffectParam(owner.layerId, owner.sourceId, 'gradient', candidate);
    }, GRADIENT_RAMP_REVIEW_COPY.undoLabel);
    const after = useEditorStore.getState();
    // The native command witness is installed only after document and History notifications return.
    const command = commandPublishedForDocument(after.document);
    result = !dispatched ? 'refused'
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
  setMessage(GRADIENT_RAMP_REVIEW_COPY[result]);
  return result;
}
