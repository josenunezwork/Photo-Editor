import { useRef, useState, type RefObject } from 'react';

import type { ShowNotification } from '@/lib/platform/notifications';
import { layerCountHistoryLabel, setDocumentForLayerMutation } from '@/state/layerStateHelpers';
import { isOnScreen, sameEditTarget, sameIds } from './layerEditOwner';
import { LAYER_GROUPING_WORKFLOW_COPY as COPY } from './layerGroupingWorkflowCopy';
import { useLayerReview } from './useLayerReview';

export function useLayerGroupingWorkflow(panelRef: RefObject<HTMLDivElement>, filterKey: string, filterActive: boolean, notify: ShowNotification | undefined) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRequestRef = useRef(false);
  const { admitted, commit, open, ...review } = useLayerReview({
    panelRef, filterKey, notify, copy: COPY, methods: ['groupActiveLayer'], available: !filterActive,
    load: () => import('@/ui/panels/layer-grouping-lazy/LayerGroupingDialog'),
    project: (module, document, state) => module.buildGroupingReview(document, state.selectedLayerIds),
    workspace: (module) => module.LayerGroupingDialog,
  });
  const { launcherRef, presentation } = review;
  const apply = (name: string) => {
    const now = admitted();
    if (!now || now.review.reason) return;
    const { visit, module, document } = now;
    let before: Parameters<typeof setDocumentForLayerMutation>[1] | null = null;
    let selected: readonly string[] = [];
    commit(visit, {
      label: layerCountHistoryLabel('Group', now.review.roots.length),
      message: (after) => COPY.applied(after.document?.layers.find((layer) => layer.id === after.activeLayerId)?.name ?? name),
      run: (state) => { before = state; selected = state.selectedLayerIds; state.groupActiveLayer(true, name); },
      matches: (next) => module.groupingSuccessorMatches(document, next, selected, name),
      // The new group is chosen afterwards, exactly as the store chooses it.
      chooses: (next) => {
        if (!next.document || !before) return false;
        const expected = setDocumentForLayerMutation(next.document, before, [next.document.activeLayerId!]);
        return next.activeLayerId === expected.activeLayerId && sameEditTarget(expected.activeEditTarget, next.activeEditTarget)
          && sameIds(expected.selectedLayerIds, next.selectedLayerIds) && next.selectedEffectId === expected.selectedEffectId;
      },
    });
  };
  const requestFromMenu = () => { menuRequestRef.current = true; };
  const onMenuOpenChange = (next: boolean) => {
    if (next && presentation) return;
    if (next) menuRequestRef.current = false;
    setMenuOpen(next);
  };
  const onMenuCloseAutoFocus = (event: Event) => {
    if (!menuRequestRef.current) return;
    menuRequestRef.current = false;
    event.preventDefault();
    const opener = launcherRef.current;
    if (!open() && opener && isOnScreen(opener)) opener.focus({ preventScroll: true });
  };
  return { ...review, menuOpen, requestFromMenu, onMenuOpenChange, onMenuCloseAutoFocus, apply };
}
