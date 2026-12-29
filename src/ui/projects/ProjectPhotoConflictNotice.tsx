import { useCallback, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import { projectPhotoHead, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { linkedFileHandle, readLinkedFile } from '@/lib/library/linkedSource';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS } from '@/ui/layout/EditorNoticeSeat';
import { projectDocumentLink, projectPhotoIsStale, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { findOwnWork } from './openPhotoOwnWork';
import { projectPhotoConflictOrigin } from './projectDocumentLinkState';
import { isProjectPhotoConflictMessage, projectLinkedFailureMessage, projectPhotoConflictMessage, PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { RELOAD_BUTTON_ID, setCanvasConflictTarget } from './projectPhotoConflictPlacement';
import { refreshProjectPhotoCache, saveProjectEdit } from './saveProjectEdit';
import { ProjectSnapshotFallbackDialog } from './ProjectSnapshotFallbackDialog';
import { editableSnapshotDecision } from './projectSnapshotModel';
import { claimProjectVersionWorkLease, getProjectVersionWorkLease, releaseProjectVersionWorkLease,
  subscribeProjectVersionWorkLease } from './projectVersionWorkLease';
import { SECONDARY } from './projectButtonStyles';

/**
 * Thrown by `reloadLatest` when the person dismissed the permission prompt or the read was called off: not a
 * failure. It keeps the general message so callers that only read `message` see what they saw before.
 */
export class ReloadCancelled extends Error { constructor() { super(COPY.reloadFailed); } }

/** The sentence for a Reload Latest rejection, or null when the person called it off. */
export function reloadFailureMessage(error: unknown): string | null {
  if (error instanceof ReloadCancelled) return null;
  if (error instanceof DOMException && error.name === 'NotFoundError') return COPY.reloadMissing;
  if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) return COPY.reloadNoAccess;
  return COPY.reloadFailed;
}

export async function reloadLatest(actions: CanvasActions, project: LibraryProject, refId: string, source: Document, sourceTabId: string) {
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
      const handle = linkedFileHandle(sourceKind);
      const read = await readLinkedFile(sourceKind, { prompt: true });
      if (!read.ok) {
        throw read.reason === 'missing' || read.reason === 'no-access' ? read.error
          : read.reason === 'cancelled' || read.reason === 'denied' ? new ReloadCancelled() : new Error(COPY.reloadFailed);
      }
      const { file } = read;
      // Checked after the read, as before: a tab change while the file opens still refuses.
      if (readTab() !== source || useEditorStore.getState().document !== before) throw new Error(COPY.reloadFailed);
      return actions.openFileByMode(file, 'open', { preserveHubOnOpen, checkOpenRasterAppearance: false }, handle);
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
    // Closing a dirty source tab can switch focus back to sourceTabId while leaving latestTabId parked.
    const latestTab = tabs.tabs.find(tab => tab.id === latestTabId);
    const latestTabDocument = tabs.activeTabId === latestTabId
      ? useEditorStore.getState().document
      : latestTab?.session?.document;
    if (latestTab && latestTabDocument === latest) {
      await actions.closeDocumentTab(latestTabId);
    }
    return false;
  }
  return true;
}

export interface ProjectPhotoConflictNoticeProps {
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

const EDITOR_BUTTON = SECONDARY + ' pointer-events-auto';

export function ProjectPhotoConflictNotice({ actions, project, photo, document, tabId, busy, forced, onSaveAsNew, onReloaded, editor }: ProjectPhotoConflictNoticeProps) {
  const [reloading, setReloading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const reloadButton = useRef<HTMLButtonElement | null>(null);
  const setReloadButton = useCallback((node: HTMLButtonElement | null) => {
    reloadButton.current = node;
    if (editor) setCanvasConflictTarget(node);
  }, [editor]);
  // Without own work a new version would only put the older photo in front.
  const hasOwnWork = useEditorStore(() => !!document && !!tabId
    && (!projectPhotoIsStale(document, project, photo) || findOwnWork({ tabId, document, project, photo }) !== null));
  const head = projectPhotoHead(photo);
  if (!document || !tabId || !head || (!forced && !projectPhotoIsStale(document, project, photo))) return null;
  const inactive = Boolean(busy || reloading);
  return <div className={editor ? EDITOR_NOTICE_CLASS + ' border-danger bg-danger-surface' : 'space-y-1 text-[12px]'}
    data-project-photo-conflict="true">
    <div className={editor ? EDITOR_NOTICE_MESSAGE_CLASS + ' focus-ring' : undefined} tabIndex={editor ? 0 : undefined}>
      <p role="alert">{projectPhotoConflictMessage(projectPhotoConflictOrigin(project, photo, document))}</p>
      <p>{hasOwnWork ? COPY.conflictEditsOpen : COPY.conflictNothingUnsaved}</p>
      {failure ? <p role="status">{failure}</p> : null}
    </div>
    <div className={editor ? 'flex shrink-0 gap-1.5' : 'flex flex-wrap gap-1.5'}>
      {/* aria-disabled, not disabled: a natively disabled button drops focus to the page while the reload runs. */}
      <button type="button" id={editor ? RELOAD_BUTTON_ID : undefined}
        ref={setReloadButton}
        className={editor ? EDITOR_BUTTON : SECONDARY} aria-disabled={inactive || undefined} onClick={() => {
        if (inactive) return;
        setReloading(true); setFailure(null);
        void reloadLatest(actions, project, photo.id, document, tabId)
          .then(reloaded => { if (reloaded) onReloaded?.(); })
          .catch(error => setFailure(reloadFailureMessage(error))).finally(() => {
            setReloading(false);
            const button = reloadButton.current;
            const focused = globalThis.document.activeElement;
            if (button?.isConnected && (!focused || focused === globalThis.document.body)) button.focus();
          });
      }}>{COPY.reloadLatest}</button>
      {hasOwnWork ? <button type="button" className={editor ? EDITOR_BUTTON : SECONDARY} aria-disabled={inactive || undefined}
        onClick={event => { if (!inactive) onSaveAsNew(head, event); }}>{COPY.saveAsNewVersion}</button> : null}
    </div>
  </div>;
}


/**
 * After a successful Save as New Version the photo is no longer stale, so the notice and its focused Save button
 * unmount and focus falls to the page. On the next frame, unless someone else has claimed focus, continue on the
 * canvas the notice sat over.
 */
function focusCanvasIfDropped() {
  requestAnimationFrame(() => {
    const focused = globalThis.document.activeElement;
    if (focused && focused !== globalThis.document.body && focused.isConnected) return;
    globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
  });
}

export function EditorConflictRecovery({ actions, document, photo, project, tabId }: {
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
      focusCanvasIfDropped();
    } catch (error) {
      const message = projectLinkedFailureMessage(error);
      if (!isProjectPhotoConflictMessage(message)) setFailure(message);
    } finally { releaseProjectVersionWorkLease(lease); }
  };
  return <>
    <ProjectPhotoConflictNotice editor actions={actions} project={project} photo={photo} document={document} tabId={tabId}
      busy={busy} onSaveAsNew={head => { void save(head, 'editable'); }} />
    {failure ? <div className={EDITOR_NOTICE_CLASS + ' border-danger bg-danger-surface'} role="status"><p className={EDITOR_NOTICE_MESSAGE_CLASS + ' focus-ring'} tabIndex={0}>{failure}</p></div> : null}
    <ProjectSnapshotFallbackDialog open={fallback?.document === document} onOpenChange={open => { if (!open) setFallback(null); }}
      onConfirm={() => { if (fallback?.document === document) void save(fallback.head, 'flattened'); }} />
  </>;
}
