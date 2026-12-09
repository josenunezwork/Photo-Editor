import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

import { DocumentNavigator } from './DocumentNavigator';
import type { DocumentNavigatorVisit } from './useDocumentNavigatorLauncher';

const EMPTY_DOCUMENT_TABS = [] as const;

export function DocumentNavigatorHost({ visit, onClose }: {
  visit: DocumentNavigatorVisit;
  onClose: (visit: DocumentNavigatorVisit) => void;
}) {
  const actions = useCanvasActionsView();
  if (!visit.active) return null;

  return (
    <DocumentNavigator activeTabId={actions?.activeDocumentTabId ?? null}
      busy={!actions || actions.documentTabsBusy} open showTrigger={false}
      tabs={actions?.documentTabs ?? EMPTY_DOCUMENT_TABS}
      onOpenChange={(open) => { if (!open) onClose(visit); }}
      onActivate={async (tabId, isCurrentRequest) => {
        const isCurrent = () => visit.active && isCurrentRequest()
          && useEditorStore.getState().hubOpen === visit.hubOpen;
        if (!actions || !isCurrent() || useDocumentTabsStore.getState().busy
          || !useDocumentTabsStore.getState().tabs.some((tab) => tab.id === tabId && tab.kind === 'document')) return false;
        await actions.switchDocumentTab(tabId);
        const published = useDocumentTabsStore.getState();
        if (!isCurrent() || published.activeTabId !== tabId
          || !published.tabs.some((tab) => tab.id === tabId && tab.kind === 'document')) return false;
        if (visit.hubOpen) {
          useEditorStore.getState().setHubOpen(false);
          return !useEditorStore.getState().hubOpen;
        }
        return true;
      }}
      onReviewRecovery={actions?.reviewRecoveryCheckpoints}
      onReviewTabsToClose={actions?.reviewOpenDocumentClose} />
  );
}
