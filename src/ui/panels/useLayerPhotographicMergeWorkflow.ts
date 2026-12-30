import type { RefObject } from 'react';

import type { LayerPhotographicMergeActions, LayerPhotographicMergeBinding, LayerPhotographicMergeOutcome } from '@/lib/layer/layerPhotographicMergeContract';
import type { MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { layerEditOwnerIsCurrent, sameEditTarget, sameSurroundings } from './layerEditOwner';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY as COPY } from './layerPhotographicMergeWorkflowCopy';
import { useLayerReview } from './useLayerReview';

interface MergeOwner {
  readonly capture: WeakRef<LayerPhotographicMergeActions['captureLayerPhotographicMerge']>;
  readonly runner: LayerPhotographicMergeActions['runReviewedMultiLayerMerge'];
  binding: LayerPhotographicMergeBinding | null;
  cancel: (() => void) | null;
}

/** Unlike the other reviews its edit takes time and is made by the canvas, which proves the History step itself. */
export function useLayerPhotographicMergeWorkflow(panelRef: RefObject<HTMLDivElement>, filterKey: string,
  actions: (CanvasActions & Partial<LayerPhotographicMergeActions>) | null, displayedLayerIds: ReadonlySet<string>) {
  const capture = actions?.captureLayerPhotographicMerge, runner = actions?.runReviewedMultiLayerMerge;
  const available = Boolean(capture && runner);
  const portsHold = ({ extra }: { readonly extra: MergeOwner }) => actions?.captureLayerPhotographicMerge === extra.capture.deref()
    && actions?.runReviewedMultiLayerMerge === extra.runner;
  const { admitted, closeVisit, finish, isOpen, publish, settle, ...review } = useLayerReview({
    panelRef, filterKey, notify: actions?.showToast, copy: COPY, methods: [], ports: [capture, runner],
    available, showsRefusal: true, needsCanvas: true,
    load: () => import('@/ui/panels/layer-photographic-merge-lazy/LayerPhotographicMergeWorkspace'),
    project: (module, document, state) => module.buildLayerPhotographicMergeReview(document, state.selectedLayerIds, displayedLayerIds),
    workspace: (module) => module.LayerPhotographicMergeWorkspace,
    begin: (): MergeOwner | null => {
      const binding = capture?.();
      if (binding?.isCurrent() && capture && runner) return { capture: new WeakRef(capture), runner, binding, cancel: null };
      binding?.release();
      return null;
    },
    // The canvas takes the binding when the merge starts; from then on it guards the merge itself.
    holds: (visit) => portsHold(visit) && (visit.phase === 'running' || Boolean(visit.extra.binding?.isCurrent())),
    release: ({ extra }) => { extra?.cancel?.(); if (extra) extra.cancel = null; extra?.binding?.release(); if (extra) extra.binding = null; },
  });
  const apply = (kind: MultiLayerMergeKind, strength?: number) => {
    const now = admitted();
    if (!now || now.review.reason || !now.review.proposals[kind] || now.review.memoryBlockedByKind[kind]) return;
    const { visit } = now, { binding } = visit.extra, before = useEditorStore.getState();
    if (!binding) return;
    visit.phase = 'running';
    publish(visit, COPY.busy);
    const isCurrent = () => {
      visit.drain();
      return isOpen(visit) && portsHold(visit) && (visit.allows !== null || layerEditOwnerIsCurrent(visit.owner, useEditorStore.getState()));
    };
    const onExecuting = () => {
      if (!isCurrent()) return false;
      visit.begun = true;
      return true;
    };
    const onPublishing = () => {
      if (!isCurrent()) return false;
      let published: WeakRef<EditorState> | null = null;
      // The canvas proves its one publication; this keeps a later change away and back from passing as the same.
      visit.allows = (next, previous, live) => {
        if (live !== next || !portsHold(visit)) return false;
        if (!published) {
          if (!layerEditOwnerIsCurrent(visit.owner, previous) || next.document === previous.document || next.history === previous.history) return false;
          published = new WeakRef(next); visit.landed = true;
          return true;
        }
        const landed = published.deref(), { owner } = visit;
        return [previous, next].every((state) => landed !== undefined && owner !== null && sameSurroundings(owner, state)
          && state.document === landed.document && state.history === landed.history && state.selectedLayerIds === landed.selectedLayerIds
          && state.activeLayerId === landed.activeLayerId && sameEditTarget(state.activeEditTarget, landed.activeEditTarget)
          && state.selectedEffectId === landed.selectedEffectId);
      };
      return true;
    };
    const onProgress = (fraction: number, step: string) => {
      if (!isOpen(visit)) return;
      const pct = Math.max(1, Math.min(99, Math.round(fraction * 100)));
      publish(visit, `${step} (${pct}%)`);
    };
    const onCancelReady = (cancel: (() => void) | null) => { visit.extra.cancel = cancel; };
    const fail = () => finish(visit, 'uncertain', COPY.uncertain);
    let pending: Promise<LayerPhotographicMergeOutcome>;
    try { pending = visit.extra.runner({ binding, kind, ...(strength !== undefined ? { strength } : {}), isCurrent, onExecuting, onPublishing, onProgress, onCancelReady }); }
    catch { fail(); return; }
    void pending.then((outcome) => {
      visit.drain();
      if (!isOpen(visit)) return;
      if (outcome.kind === 'confirmed') {
        let holds = false;
        try { holds = outcome.isCurrent(); } catch { /* Unproven is unconfirmed. */ }
        if (holds) {
          const baseMsg = COPY.confirmed(outcome.resultName, outcome.inputCount);
          settle(visit, before, outcome.notice ? `${baseMsg} ${outcome.notice}` : baseMsg);
        } else fail();
      } else if (outcome.kind === 'unconfirmed') fail();
      else if (outcome.kind === 'retired') finish(visit, 'retired', COPY.retired);
      else if (outcome.reason === 'no-match') finish(visit, 'refused', outcome.notice ?? COPY.noMatchResult);
      else finish(visit, 'refused', COPY[({ selection: 'selectionResult', memory: 'memoryResult', load: 'loadResult', unavailable: 'refused' } as const)[outcome.reason]]);
    }, () => { if (isOpen(visit)) fail(); });
  };
  /** Closes, and opens again on what is selected now. A merge under way or not proven stays as it is. */
  const refresh = () => {
    const phase = review.presentation?.phase;
    if (phase !== 'running' && phase !== 'uncertain') closeVisit(true);
  };
  return { ...review, refresh, apply, available };
}
