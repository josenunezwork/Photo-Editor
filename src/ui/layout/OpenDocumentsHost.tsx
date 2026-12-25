import { useMemo } from 'react';

import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { saveAllOpenPhotos } from '@/lib/shell/saveAllPort';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabUnsaved } from '@/ui/projects/projectCollectionSaveState';

import { readDocumentTabSave } from './documentTabSaveText';
import { OpenDocumentsButton } from './OpenDocumentsButton';
import type { OpenDocumentsVisit } from './useOpenDocumentsLauncher';

const EMPTY_DOCUMENT_TABS = [] as const;

export function OpenDocumentsHost({ visit, onClose }: {
  visit: OpenDocumentsVisit;
  onClose: (visit: OpenDocumentsVisit) => void;
}) {
  const actions = useCanvasActionsView();
  const tabUnsaved = useDocumentTabUnsaved();
  // A save changes the words without changing whether the tab is unsaved.
  useEditorStore((state) => state.savedProjectName);
  useEditorStore((state) => state.savedProjectDestination);
  const documentTabs = actions?.documentTabs;
  const tabs = useMemo(() => {
    if (!documentTabs) return EMPTY_DOCUMENT_TABS;
    return documentTabs.map((tab) => {
      const dirty = tabUnsaved(tab);
      return dirty === tab.dirty ? tab : { ...tab, dirty };
    });
  }, [documentTabs, tabUnsaved]);
  if (!visit.active) return null;

  return (
    <OpenDocumentsButton activeTabId={actions?.activeDocumentTabId ?? null}
      busy={!actions || actions.documentTabsBusy} open showTrigger={false}
      saveText={(tab) => readDocumentTabSave(tab).text}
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
      onReviewTabsToClose={actions?.reviewOpenDocumentClose}
      onSaveAll={() => { void saveAllOpenPhotos(); }} />
  );
}
