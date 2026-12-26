import { useRef, type RefObject } from 'react';

import type { ShowNotification } from '@/lib/platform/notifications';
import { LAYER_NAMING_WORKFLOW_COPY as COPY } from './layerNamingWorkflowCopy';
import { useLayerReview } from './useLayerReview';

export function useLayerNamingWorkflow(panelRef: RefObject<HTMLDivElement>, filterKey: string, notify: ShowNotification | undefined) {
  const menuRequestRef = useRef(false);
  const { admitted, commit, finish, ...review } = useLayerReview({
    panelRef, filterKey, notify, copy: COPY, methods: ['setLayerNames'],
    load: () => import('@/ui/panels/layer-naming-lazy/LayerNamingWorkspace'),
    project: (module, document, state) => module.buildLayerNamingReview(document, state.selectedLayerIds),
    workspace: (module) => module.LayerNamingWorkspace,
  });
  const apply = (names: readonly string[]) => {
    const now = admitted();
    if (!now || now.review.reason) return;
    const { visit, module, document } = now, members = module.layerNamingMembers(now.review, names);
    if (!members) return;
    const changedCount = members.filter((member) => member.name !== member.originalName).length;
    if (changedCount === 0) { finish(visit, 'unchanged', COPY.noChange); return; }
    commit(visit, {
      label: 'Rename layers', message: COPY.applied(changedCount),
      run: (before) => before.setLayerNames({ expectedDocument: document, members }),
      matches: (next) => module.layerNamingSuccessorMatches(document, next, members),
    });
  };
  const clearContextMenuRequest = () => { menuRequestRef.current = false; };
  const requestFromContextMenu = () => { menuRequestRef.current = true; };
  const onContextMenuCloseAutoFocus = () => {
    if (!menuRequestRef.current) return false;
    menuRequestRef.current = false;
    const details = panelRef.current?.querySelector<HTMLDetailsElement>('details[data-layer-tools]');
    if (details) details.open = true;
    review.open();
    return true;
  };
  return { ...review, apply, clearContextMenuRequest, requestFromContextMenu, onContextMenuCloseAutoFocus };
}
