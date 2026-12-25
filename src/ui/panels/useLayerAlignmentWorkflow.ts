import type { RefObject } from 'react';

import type { LayerAlignKind, LayerAlignTarget } from '@/lib/layer/layerAlign';
import type { ShowNotification } from '@/lib/platform/notifications';
import { LAYER_ALIGNMENT_WORKFLOW_COPY as COPY } from './layerAlignmentWorkflowCopy';
import { useLayerReview } from './useLayerReview';

export function useLayerAlignmentWorkflow(panelRef: RefObject<HTMLDivElement>, filterKey: string, notify: ShowNotification | undefined) {
  const { admitted, commit, finish, ...review } = useLayerReview({
    panelRef, filterKey, notify, copy: COPY, methods: ['alignLayerSelection'],
    load: () => import('@/ui/panels/layer-alignment-lazy/LayerAlignmentWorkspace'),
    project: (module, document, state) => module.buildLayerAlignmentReview(document, state.selectedLayerIds),
    workspace: (module) => module.LayerAlignmentWorkspace,
  });
  const apply = (kind: LayerAlignKind, target: LayerAlignTarget) => {
    const now = admitted();
    if (!now || now.review.reason) return;
    const { visit, module, document, review: { memberIds } } = now;
    const { reason, changedCount } = module.layerAlignmentReviewProposal(now.review, kind, target);
    if (reason) return;
    if (changedCount === 0) { finish(visit, 'unchanged', COPY.noChange); return; }
    commit(visit, {
      label: module.LAYER_ALIGNMENT_COMMAND_LABEL, message: COPY.applied(changedCount),
      run: (before) => before.alignLayerSelection({ expectedDocument: document, memberIds, kind, target }),
      matches: (next) => module.layerAlignmentSuccessorMatches(document, next, memberIds, kind, target),
    });
  };
  return { ...review, apply };
}
