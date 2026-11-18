import { createContext, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import { projectPhotoHead, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { useLibraryStore } from '@/state/libraryStore';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink, projectDocumentLink, projectPhotoIsStale, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { refreshProjectPhotoCache, saveProjectEdit } from './saveProjectEdit';
import { ProjectSnapshotFallbackDialog } from './ProjectSnapshotFallbackDialog';
import { editableSnapshotDecision } from './projectSnapshotModel';
import { claimProjectVersionWorkLease, getProjectVersionWorkLease, releaseProjectVersionWorkLease,
  subscribeProjectVersionWorkLease } from './projectVersionWorkLease';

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
  editor?: boolean;
}

const BUTTON = 'focus-ring min-h-8 rounded border border-border bg-input px-2 py-1 text-[11px] text-primary hover:bg-hover disabled:opacity-50';

export function ProjectPhotoConflictNotice({ actions, project, photo, document, tabId, busy, forced, onSaveAsNew, onReloaded, editor }: Props) {
  const [reloading, setReloading] = useState(false);
  const [failure, setFailure] = useState(false);
  const head = projectPhotoHead(photo);
  if (!document || !tabId || !head || (!forced && !projectPhotoIsStale(document, project, photo))) return null;
  return <div className={editor ? 'flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-danger bg-danger-surface px-3 py-2 text-[12px] text-primary' : 'space-y-1 text-[12px]'}
    data-project-photo-conflict="true">
    <p role="alert">{COPY.stalePhoto}</p>
    {failure ? <p role="status">{COPY.reloadFailed}</p> : null}
    <div className="flex flex-wrap gap-1.5">
      <button type="button" id={editor ? RELOAD_BUTTON_ID : undefined} className={BUTTON} disabled={busy || reloading} onClick={() => {
        setReloading(true); setFailure(false);
        void reloadLatest(actions, project, photo.id, document, tabId)
          .then(reloaded => { if (reloaded) onReloaded?.(); })
          .catch(() => setFailure(true)).finally(() => setReloading(false));
      }}>{COPY.reloadLatest}</button>
      <button type="button" className={BUTTON} disabled={busy || reloading} onClick={event => onSaveAsNew(head, event)}>{COPY.saveAsNewVersion}</button>
    </div>
  </div>;
}


const RELOAD_BUTTON_ID = 'project-photo-conflict-reload';
export const ProjectPhotoConflictCanvasContext = createContext(false);

export function ProjectPhotoConflictLink({ className = BUTTON }: { className?: string }) {
  const busy = useSyncExternalStore(subscribeProjectVersionWorkLease, getProjectVersionWorkLease) !== null;
  return <button type="button" className={className} disabled={busy}
    onClick={event => event.currentTarget.ownerDocument.getElementById(RELOAD_BUTTON_ID)?.focus()}>{COPY.reviewSaveConflict}</button>;
}

/** The editor owns one notice across dock changes. The project page and modal Ask have their own seat. */
export function ProjectEditorPhotoConflictNotice({ actions }: { actions: CanvasActions | null }) {
  const document = useEditorStore(state => state.document);
  const tabId = useDocumentTabsStore(state => state.activeTabId);
  const link = document && getProjectDocumentLink(document.id);
  const project = useLibraryStore(state => state.projects.find(item => item.id === link?.projectId && item.deletedAt === undefined));
  const photo = project?.documents.find(item => item.id === link?.refId);
  if (!actions || !document || !tabId || !project || !photo || !projectPhotoIsStale(document, project, photo)) return null;
  return <EditorConflictRecovery key={tabId + ':' + document.id} actions={actions} document={document} photo={photo} project={project} tabId={tabId} />;
}

function EditorConflictRecovery({ actions, document, photo, project, tabId }: {
  actions: CanvasActions; document: Document; photo: LibraryDocumentRef; project: LibraryProject; tabId: string;
}) {
  const busy = useSyncExternalStore(subscribeProjectVersionWorkLease, getProjectVersionWorkLease) !== null;
  const [failure, setFailure] = useState<string | null>(null);
  const [fallback, setFallback] = useState<{ document: Document; head: ProjectPhotoHead } | null>(null);
  const save = async (head: ProjectPhotoHead, fidelity: SnapshotFidelity) => {
    const current = () => useEditorStore.getState().document === document && !useEditorStore.getState().hubOpen
      && useDocumentTabsStore.getState().activeTabId === tabId;
    if (!current()) return;
    const lease = claimProjectVersionWorkLease();
    if (lease === null) return;
    setFailure(null);
    try {
      if (fidelity === 'editable') {
        const decision = editableSnapshotDecision(await assessProjectSnapshotCapacity(document, fidelity));
        if (!current()) return;
        if (decision.kind === 'confirm-flattened') { setFallback({ document, head }); return; }
        if (decision.kind === 'blocked') { setFailure(decision.message); return; }
      }
      await saveProjectEdit(project.id, photo, document, actions, fidelity, { expectedHead: head, assertMaySave: current });
      actions.showToast?.(COPY.saved, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : COPY.failed;
      if (message !== COPY.stalePhoto) setFailure(message);
    } finally { releaseProjectVersionWorkLease(lease); }
  };
  return <>
    <ProjectPhotoConflictNotice editor actions={actions} project={project} photo={photo} document={document} tabId={tabId}
      busy={busy} onSaveAsNew={head => { void save(head, 'editable'); }} />
    {failure ? <p className="bg-danger-surface px-3 pb-2 text-[12px] text-primary" role="status">{failure}</p> : null}
    <ProjectSnapshotFallbackDialog open={fallback?.document === document} onOpenChange={open => { if (!open) setFallback(null); }}
      onConfirm={() => { if (fallback?.document === document) void save(fallback.head, 'flattened'); }} />
  </>;
}
