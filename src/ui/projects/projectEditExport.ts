import { photoReplacementEpoch } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { projectEditorSession, projectSessionHasUnsavedEdit } from './projectEditorSession';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

export function projectExportOriginalHandle(ref: LibraryDocumentRef): FileSystemFileHandle | undefined {
  if (ref.source.kind === 'handle') return ref.source.handle;
  return photoReplacementEpoch(ref) === 0 ? ref.originalHandle : undefined;
}

export async function readProjectExportOriginal(handle: FileSystemFileHandle): Promise<File> {
  if (!await ensureReadPermission(handle)) throw new Error(COPY.exportReadDenied);
  return handle.getFile();
}

/**
 * True when a project photo has both an exportable original and a distinct
 * edited appearance: an active retained original file, or an unsaved edit in an
 * open tab. A replaced photo's retained `originalHandle` points at the
 * pre-replace file, so Export "Originals" uses the current head's source
 * instead of that superseded handle.
 */
export function projectDocumentHasEdits(
  ref: LibraryDocumentRef,
  session: ReturnType<typeof projectEditorSession> | null = null,
): boolean {
  const hasActiveOriginalHandle = Boolean(ref.originalHandle) && photoReplacementEpoch(ref) === 0;
  return hasActiveOriginalHandle || (session !== null && projectSessionHasUnsavedEdit(ref, session));
}

export async function projectEditExportFile(projectId: string, ref: LibraryDocumentRef, choice: 'edited' | 'originals', actions: CanvasActions, original: (ref: LibraryDocumentRef) => Promise<File | null>): Promise<File | null> {
  if (choice === 'originals') {
    const handle = projectExportOriginalHandle(ref);
    return handle ? readProjectExportOriginal(handle) : original(ref);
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
