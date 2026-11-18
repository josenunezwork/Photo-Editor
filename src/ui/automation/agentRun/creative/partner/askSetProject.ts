import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { ASK_SET_COPY as COPY } from './askSetCopy';

/** Opens for preview only; the look and Library publication wait for the sheet's Keep. */
export async function openAskSetProjectPhoto(project: LibraryProject, refId: string, actions: CanvasActions) {
  const ref = project.documents.find(item => item.id === refId);
  if (!ref || ref.source.kind === 'placeholder') throw new Error(COPY.loadFailed);
  const tabs = useDocumentTabsStore.getState();
  const existing = projectEditorSession(project.id, refId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
  if (existing) {
    await actions.switchDocumentTab(existing.tabId);
    const document = useEditorStore.getState().document;
    if (document !== existing.document) throw new Error(COPY.changed);
    return { id: existing.tabId, name: ref.title, document, projectRefId: ref.id };
  }
  const before = useEditorStore.getState().document;
  let opened: boolean;
  if (ref.source.kind === 'snapshot') opened = (await actions.openLibrarySnapshotInTab(ref.source.tileDocumentId, ref.title, { preserveHubOnOpen: true })).opened;
  else {
    if (!await ensureReadPermission(ref.source.handle)) throw new Error(COPY.loadFailed);
    const file = await ref.source.handle.getFile();
    opened = (await actions.openFileByMode(file, 'open', { preserveHubOnOpen: true }, ref.source.handle)).opened;
  }
  const document = useEditorStore.getState().document;
  const tabId = useDocumentTabsStore.getState().activeTabId;
  if (!opened || !document || document === before || !tabId || useDocumentTabsStore.getState().tabs.find(tab => tab.id === tabId)?.session?.document !== document) throw new Error(COPY.capacity);
  rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
  return { id: tabId, name: ref.title, document, projectRefId: ref.id };
}
