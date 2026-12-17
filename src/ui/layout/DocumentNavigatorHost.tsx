import { useMemo } from 'react';

import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useSavedProjectTabIds } from '@/ui/projects/projectCollectionSaveState';

import { DocumentNavigator } from './DocumentNavigator';
import type { DocumentNavigatorVisit } from './useDocumentNavigatorLauncher';

const EMPTY_DOCUMENT_TABS = [] as const;

export function DocumentNavigatorHost({ visit, onClose }: {
  visit: DocumentNavigatorVisit;
  onClose: (visit: DocumentNavigatorVisit) => void;
}) {
  const actions = useCanvasActionsView();
  const savedProjectTabIds = useSavedProjectTabIds();
  const documentTabs = actions?.documentTabs;
  // Same rule as the tab strip: a tab saved into a project collection is not "unsaved".
  const tabs = useMemo(() => {
    if (!documentTabs) return EMPTY_DOCUMENT_TABS;
    if (savedProjectTabIds.size === 0) return documentTabs;
    return documentTabs.map((tab) => tab.dirty && savedProjectTabIds.has(tab.id) ? { ...tab, dirty: false } : tab);
  }, [documentTabs, savedProjectTabIds]);
  if (!visit.active) return null;

  return (
    <DocumentNavigator activeTabId={actions?.activeDocumentTabId ?? null}
      busy={!actions || actions.documentTabsBusy} open showTrigger={false}
      tabs={tabs}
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
