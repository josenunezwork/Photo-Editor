import type { RefObject } from 'react';

import type { ShowNotification } from '@/lib/platform/notifications';
import type { LayerClippingWorkspaceProps } from '@/ui/panels/layer-clipping-lazy/LayerClippingWorkspace';
import { LAYER_CLIPPING_WORKFLOW_COPY as COPY } from './layerClippingWorkflowCopy';
import { useLayerReview } from './useLayerReview';

export function useLayerClippingWorkflow(panelRef: RefObject<HTMLDivElement>, notify: ShowNotification | undefined) {
  const { admitted, choose: show, commit, finish, ...review } = useLayerReview({
    panelRef, notify, copy: COPY, methods: ['setLayerClipToBelow', 'setAdjustmentScope'],
    load: () => import('@/ui/panels/layer-clipping-lazy/LayerClippingWorkspace'),
    project: (module, document) => module.buildClippingReview(document, document.activeLayerId!),
    workspace: (module) => module.LayerClippingWorkspace,
  });
  const choose: LayerClippingWorkspaceProps['onChoose'] = (targetId, choice) => {
    const now = admitted();
    if (now) show(now.visit, now.module.buildClippingReview(now.document, now.document.activeLayerId!, targetId, choice));
  };
  const apply = () => {
    const now = admitted();
    if (!now || !now.review.choice || now.review.reason) return;
    const { visit, module, document, review: { choice, targetId } } = now;
    const checked = module.buildClippingReview(document, document.activeLayerId!, targetId, choice);
    if (!module.clippingReviewsEqual(now.review, checked) || checked.reason) { finish(visit, 'refused', COPY.refused); return; }
    if (checked.changedCount === 0) { finish(visit, 'unchanged', COPY.unchanged); return; }
    commit(visit, {
      label: choice === 'clip' ? 'Create clipping mask' : choice === 'release' ? 'Release clipping mask' : 'Change adjustment scope',
      message: COPY.applied,
      run: (before) => {
        if (choice === 'clip' || choice === 'release') before.setLayerClipToBelow(targetId, choice === 'clip');
        else before.setAdjustmentScope(targetId, choice);
      },
      matches: (next) => module.clippingSuccessorMatches(document, next, now.review),
    });
  };
  const name = review.presentation?.documentName ?? '', documentNameShortened = name.length > 160;
  return { ...review, choose, apply, documentNameShortened, documentName: documentNameShortened ? name.slice(0, 159) + '…' : name };
}
