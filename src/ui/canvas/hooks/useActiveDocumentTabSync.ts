import { useEffect } from 'react';

import {
  createEmptyDocumentTab,
  documentTabTitle,
  estimateDocumentSessionBytes,
  type DocumentTabSession,
} from '@/lib/document/documentTabs';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

interface ActiveDocumentTabSyncInput {
  readonly document: Document | null;
  readonly dirty: boolean;
  /** Only a trigger: a new history (Undo, Redo, commit) re-captures the session. */
  readonly history: unknown;
  readonly savedProjectName: string | null;
  readonly activeDocumentTabIdRef: { readonly current: string };
  readonly documentTabsRef: { readonly current: DocumentTabSession[] };
  readonly tabTransitionRef: { readonly current: boolean };
  readonly commitDocumentTabState: (tabs: DocumentTabSession[], activeTabId?: string) => void;
}

/**
 * Keeps the active tab's stored session, title, unsaved mark and memory in step with the
 * editor. A live-preview tick (a slider drag) stamps a transient (negative) revision; when
 * that tick changes nothing the tab strip shows, the tab keeps its last committed session
 * until the drag commits or cancels, so a tick does not republish every tab and canvas view.
 */
export function useActiveDocumentTabSync({
  document,
  dirty,
  history,
  savedProjectName,
  activeDocumentTabIdRef,
  documentTabsRef,
  tabTransitionRef,
  commitDocumentTabState,
}: ActiveDocumentTabSyncInput): void {
  useEffect(() => {
    if (tabTransitionRef.current) {
      return;
    }

    const activeTabId = activeDocumentTabIdRef.current;
    const currentTab = documentTabsRef.current.find((tab) => tab.id === activeTabId);

    if (!currentTab) {
      return;
    }

    if (
      document
      && isTransientRenderRevision(document.revision)
      && currentTab.kind === 'document'
      && currentTab.dirty === dirty
      && currentTab.title === documentTabTitle(document.name, savedProjectName)
    ) {
      return;
    }

    const session = useEditorStore.getState().captureDocumentSession();
    const nextTab: DocumentTabSession = document
      ? {
          ...currentTab,
          title: documentTabTitle(document.name, savedProjectName),
          kind: 'document',
          dirty,
          memoryBytes: estimateDocumentSessionBytes(session),
          session,
        }
      : createEmptyDocumentTab(currentTab.id);

    if (
      currentTab.title === nextTab.title
      && currentTab.kind === nextTab.kind
      && currentTab.dirty === nextTab.dirty
      && currentTab.session?.document === nextTab.session?.document
      && currentTab.session?.history === nextTab.session?.history
      && currentTab.memoryBytes === nextTab.memoryBytes
    ) {
      return;
    }

    commitDocumentTabState(
      documentTabsRef.current.map((tab) => tab.id === activeTabId ? nextTab : tab),
      activeTabId,
    );
  }, [activeDocumentTabIdRef, commitDocumentTabState, dirty, document, documentTabsRef, history, savedProjectName, tabTransitionRef]);
}
