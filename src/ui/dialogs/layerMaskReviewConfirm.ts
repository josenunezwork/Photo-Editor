import { layerMaskApplyDisabledReason } from '@/lib/layer/layerMaskActions';
import type { Document } from '@/model/Document';
import { useEditorStore, commandPublishedForDocument } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { LAYER_MASK_REVIEW_COPY as COPY } from '@/ui/dialogs/layerMaskReviewCopy';
import { useLayerMaskReviewStore, owner, dispatch, current, retireLayerMaskReview, sameEnvironment, maskPostimage, sameTarget, stopWatching, capture, watch, type LayerMaskReview, openingIntent, reviewGeneration, releaseOpening, requestLayerMaskReview, closeLayerMaskReview } from '@/ui/dialogs/layerMaskReviewStore';

export function admitLayerMaskReviewPresentation(visit: object): boolean {
  const intent = openingIntent;
  if (!intent || intent.visit !== visit || intent.retired) return false;
  intent.drain();
  if (intent.retired || useLayerMaskReviewStore.getState().review?.visit !== visit) return false;
  if (globalThis.document.visibilityState !== 'visible' || !globalThis.document.hasFocus()) {
    closeLayerMaskReview(visit);
    return false;
  }
  intent.admitted = true;
  return true;
}

export function bindLayerMaskReviewContent(visit: object, content: HTMLElement | null): void {
  if (content && openingIntent?.visit === visit) openingIntent.content = new WeakRef(content);
}

export function focusLayerMaskReviewAction(visit: object, button: HTMLButtonElement | null): void {
  const intent = openingIntent;
  if (!intent?.admitted || !intent.focusPending || !button?.isConnected
    || !intent.content?.deref()?.contains(button) || !admitLayerMaskReviewPresentation(visit)) return;
  intent.focusPending = false;
  button.focus({ preventScroll: true });
}
export function reviewCurrentLayerMask(visit: object): void {
  const review = useLayerMaskReviewStore.getState().review, state = useEditorStore.getState();
  if (!review || review.visit !== visit || review.phase !== 'retired') return;
  const layer = state.document?.layers.find((entry) => entry.id === review.layerId);
  if (state.document?.id !== review.documentId || state.activeLayerId !== review.layerId || !layer?.hasMask
    || state.hubOpen || state.zenMode || (review.operation === 'apply' && layerMaskApplyDisabledReason(layer))) {
    useLayerMaskReviewStore.setState({ review: { ...review, message: COPY.unavailable } });
    return;
  }
  requestLayerMaskReview(review.operation, review.layerId, review.origin);
}
export function confirmLayerMaskReview(visit: object): void {
  const review = useLayerMaskReviewStore.getState().review, claim = owner, before = useEditorStore.getState();
  if (!review || review.visit !== visit || review.phase !== 'review' || dispatch.guard) return;
  if (!claim || !before.document || !current(claim, before)) { retireLayerMaskReview(visit); return; }
  const source = before.document;
  const expectedTarget = before.activeEditTarget?.kind === 'mask' && before.activeEditTarget.layerId === review.layerId
    ? { kind: 'layer' as const, layerId: review.layerId } : before.activeEditTarget;
  const label = review.operation === 'apply' ? 'Apply layer mask' : 'Delete layer mask';
  let postDocument: Document | null = null, postHistory: HistoryState | null = null;
  const historyMatches = (history: HistoryState): boolean => {
    const newest = history.undoStack.at(-1), prefix = history.undoStack.slice(0, -1);
    return newest !== undefined && newest.label === label && !before.history.undoStack.includes(newest)
      && !before.history.redoStack.includes(newest) && history.redoStack.length === 0
      && prefix.length <= before.history.undoStack.length
      && prefix.every((command, index) => command === before.history.undoStack[before.history.undoStack.length - prefix.length + index]);
  };
  dispatch.departed = false;
  dispatch.guard = (state, previous) => {
    if (!sameEnvironment(claim, state)) return false;
    if (previous && ((previous.document !== source && state.document === source)
      || (previous.history !== before.history && state.history === before.history))) return false;
    if (state.document === source) return current(claim, state);
    if (!state.document || !maskPostimage(source, state.document, review.layerId) || !sameTarget(state.activeEditTarget, expectedTarget)) return false;
    if (postDocument && postDocument !== state.document) return false;
    postDocument = state.document;
    if (state.history === before.history) return true;
    if (!historyMatches(state.history) || (postHistory && postHistory !== state.history)) return false;
    postHistory = state.history;
    return true;
  };
  let threw = false, dispatched = false;
  try {
    // Consume before notifying presentation subscribers or invoking the native action.
    useLayerMaskReviewStore.setState({ review: { ...review, phase: 'dispatching', message: COPY.dispatching } });
    if (!dispatch.departed && current(claim, useEditorStore.getState())
      && useLayerMaskReviewStore.getState().review?.visit === visit && owner === claim) {
      dispatched = true;
      if (review.operation === 'apply') before.applyLayerMask(review.layerId);
      else before.deleteLayerMask(review.layerId);
    }
  } catch { threw = true; }
  const after = useEditorStore.getState();
  const corresponds = !dispatch.departed && dispatch.guard(after);
  dispatch.guard = null;
  stopWatching();
  if (useLayerMaskReviewStore.getState().review?.visit !== visit) return;
  const newest = after.history.undoStack.at(-1);
  const published = dispatched && corresponds && after.document !== null && maskPostimage(source, after.document, review.layerId)
    && historyMatches(after.history) && newest !== undefined && commandPublishedForDocument(after.document) === newest;
  const postOwner = capture(after);
  if (postOwner) watch(postOwner, visit);
  useLayerMaskReviewStore.setState({
    review: {
      ...review, phase: !dispatched ? 'retired' : published ? 'published' : 'uncertain',
      message: !dispatched ? COPY.notSubmitted : published ? threw ? COPY.publishedWithError : COPY.published : COPY.uncertain
    }
  });
}

export function captureLayerMaskReviewFocus(review: LayerMaskReview): { current: () => boolean; release: () => void; } | null {
  const claim = owner, state = useEditorStore.getState();
  const intent = openingIntent;
  if (!intent || intent.visit !== review.visit || intent.retired || !claim || state.document?.id !== review.documentId || state.activeLayerId !== review.layerId
    || useLayerMaskReviewStore.getState().review !== review || !current(claim, state)) return null;
  const closeGeneration = reviewGeneration + 1;
  return {
    current: () => {
      intent.drain();
      return !intent.retired && openingIntent === intent && reviewGeneration === closeGeneration
        && current(claim, useEditorStore.getState()) && useLayerMaskReviewStore.getState().review === null;
    },
    release: () => releaseOpening(intent),
  };
}
