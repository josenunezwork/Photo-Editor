import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { projectEditorSession } from './projectEditorSession';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

export async function projectEditExportFile(projectId: string, ref: LibraryDocumentRef, choice: 'edited' | 'originals', actions: CanvasActions, original: (ref: LibraryDocumentRef) => Promise<File | null>): Promise<File | null> {
  if (choice === 'originals') {
    const handle = ref.source.kind === 'handle' ? ref.source.handle : ref.originalHandle;
    if (handle) {
      if (!await ensureReadPermission(handle)) throw new Error(COPY.changed);
      return handle.getFile();
    }
    return original(ref);
  }
  const tabs = useDocumentTabsStore.getState();
  const session = projectEditorSession(projectId, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
  if (!session) return original(ref);
  try {
    await actions.switchDocumentTab(session.tabId);
    if (useEditorStore.getState().document !== session.document) throw new Error(COPY.changed);
    const document = session.document;
    const snapshot = await actions.snapshotComposite({ documentId: document.id, expectedDocument: document, expectedRevision: document.revision,
      includeDataUrl: false, maxEdge: Math.max(document.width, document.height) });
    if (!snapshot || snapshot.width !== document.width || snapshot.height !== document.height) throw new Error(COPY.changed);
    return new File([snapshot.blob], `${ref.title.replace(/\.[^.]+$/, '')}-edited.png`, { type: 'image/png' });
  } finally {
    if (tabs.activeTabId && useDocumentTabsStore.getState().tabs.some(tab => tab.id === tabs.activeTabId)) await actions.switchDocumentTab(tabs.activeTabId);
  }
}
