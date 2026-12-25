import { useEffect } from 'react';

import { APP_NAME } from '@/lib/brand';
import { labeledDocumentTabs } from '@/lib/document/documentTabLabels';
import { windowTitle } from '@/lib/shell/windowTitle';
import type { Document } from '@/model/Document';
import { tabInFront, useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

type SavedProjects = ReturnType<typeof useLibraryStore.getState>['projects'];
type ShowsUnsaved = (dirty: boolean, document: Document | null, savedOnce: boolean, projects: SavedProjects) => boolean;

/**
 * The window is named for the photo in front, also while that one is still on its way. A save to the linked Project clears the
 * tab dot; the title's dot follows the same rule, and `projectSaveEpoch` tells it of one.
 */
export function useWindowTitle(firstTabId: string, documentShowsUnsaved: ShowsUnsaved, projectSaveEpoch: number): void {
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const tabs = useDocumentTabsStore((state) => state.tabs);
  const openTabId = useDocumentTabsStore((state) => state.activeTabId ?? firstTabId);
  const frontTabId = useDocumentTabsStore((state) => tabInFront(state) ?? firstTabId);
  const hubProjectName = useLibraryStore((state) => state.hubProjectId === null ? null : state.projects.find(project => project.id === state.hubProjectId)?.name ?? null);
  const hubSection = useLibraryStore((state) => state.hubSection);
  const libraryProjects = useLibraryStore((state) => state.projects);
  useEffect(() => {
    const titleName = labeledDocumentTabs(tabs).find(tab => tab.id === frontTabId)?.title ?? document?.name ?? APP_NAME;
    const arriving = frontTabId === openTabId ? undefined : tabs.find(tab => tab.id === frontTabId);
    const showsUnsaved = documentShowsUnsaved(arriving?.dirty ?? dirty, arriving?.session?.document ?? document,
      useDocumentTabsStore.getState().savedDocumentByTabId.has(frontTabId), libraryProjects);
    window.document.title = windowTitle({ hubOpen, hubProjectName, hubSection, photoTitle: document ? titleName : null, dirty: showsUnsaved });
  }, [dirty, document, documentShowsUnsaved, frontTabId, hubOpen, hubProjectName, hubSection, libraryProjects, openTabId, projectSaveEpoch, tabs]);
}
