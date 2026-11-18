import { useState, type MouseEvent } from 'react';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { projectPhotoHead, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectDocumentLink, projectPhotoIsStale, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { refreshProjectPhotoCache } from './saveProjectEdit';

async function reloadLatest(actions: CanvasActions, project: LibraryProject, refId: string, source: Document, sourceTabId: string) {
  const readTab = () => {
    const tabs = useDocumentTabsStore.getState();
    return tabs.activeTabId === sourceTabId ? useEditorStore.getState().document
      : tabs.tabs.find(tab => tab.id === sourceTabId)?.session?.document;
  };
  const fresh = await loadProjectStrict(project.id);
  const ref = fresh?.documents.find(item => item.id === refId);
  if (!fresh || fresh.deletedAt !== undefined || fresh.createdAt !== project.createdAt || !ref
    || ref.source.kind === 'placeholder' || readTab() !== source) throw new Error(COPY.reloadFailed);

  const preserveHubOnOpen = useEditorStore.getState().hubOpen;
  const before = useEditorStore.getState().document;
  const priorTabs = useDocumentTabsStore.getState().tabs;
  const sourceKind = ref.source;
  const opened = sourceKind.kind === 'snapshot'
    ? await actions.openLibrarySnapshotInTab(sourceKind.tileDocumentId, ref.title, { preserveHubOnOpen })
    : await (async () => {
      const { handle } = sourceKind;
      if (!await ensureReadPermission(handle)) throw new Error(COPY.reloadFailed);
      const file = await handle.getFile();
      if (readTab() !== source || useEditorStore.getState().document !== before) throw new Error(COPY.reloadFailed);
      return actions.openFileByMode(file, 'open', { preserveHubOnOpen }, handle);
    })();
  const latest = useEditorStore.getState().document;
  const latestTabId = useDocumentTabsStore.getState().activeTabId;
  if (!opened.opened || !latest || latest === before || !latestTabId || priorTabs.some(tab => tab.id === latestTabId)) throw new Error(COPY.reloadFailed);
  rememberProjectDocumentLink(latest.id, projectDocumentLink(project.id, ref, latest.revision, fresh.createdAt));
  refreshProjectPhotoCache(fresh);

  // Leave the old tab intact until the latest photo opens. Native close asks before discarding dirty work.
  if (readTab() === source) await actions.closeDocumentTab(sourceTabId);
  const tabs = useDocumentTabsStore.getState();
  if (tabs.tabs.some(tab => tab.id === sourceTabId)) {
    if (tabs.activeTabId === latestTabId && useEditorStore.getState().document === latest) {
      await actions.closeDocumentTab(latestTabId);
    }
    return false;
  }
  return true;
}

interface Props {
  actions: CanvasActions;
  project: LibraryProject;
  photo: LibraryDocumentRef;
  document: Document | null;
  tabId: string | null;
  busy?: boolean;
  forced?: boolean;
  onSaveAsNew: (head: ProjectPhotoHead, event: MouseEvent<HTMLButtonElement>) => void;
  onReloaded?: () => void;
}

const BUTTON = 'focus-ring min-h-8 rounded border border-border bg-input px-2 py-1 text-[11px] text-primary hover:bg-hover disabled:opacity-50';

export function ProjectPhotoConflictNotice({ actions, project, photo, document, tabId, busy, forced, onSaveAsNew, onReloaded }: Props) {
  const [reloading, setReloading] = useState(false);
  const [failure, setFailure] = useState(false);
  const head = projectPhotoHead(photo);
  if (!document || !tabId || !head || (!forced && !projectPhotoIsStale(document, project, photo))) return null;
  return <div className="space-y-1 text-[12px]" data-project-photo-conflict="true">
    <p role="status">{failure ? COPY.reloadFailed : COPY.stalePhoto}</p>
    <div className="flex flex-wrap gap-1.5">
      <button type="button" className={BUTTON} disabled={busy || reloading} onClick={() => {
        setReloading(true); setFailure(false);
        void reloadLatest(actions, project, photo.id, document, tabId)
          .then(reloaded => { if (reloaded) onReloaded?.(); })
          .catch(() => setFailure(true)).finally(() => setReloading(false));
      }}>{COPY.reloadLatest}</button>
      <button type="button" className={BUTTON} disabled={busy || reloading} onClick={event => onSaveAsNew(head, event)}>{COPY.saveAsNewVersion}</button>
    </div>
  </div>;
}
