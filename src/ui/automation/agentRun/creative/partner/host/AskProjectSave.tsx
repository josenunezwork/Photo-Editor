import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { linkedFileHandle, readLinkedFile } from '@/lib/library/linkedSource';
import { ProjectPhotoConflictCanvasContext, ProjectPhotoConflictLink, ProjectPhotoConflictNotice, useCanvasConflictTarget } from '@/ui/projects/projectPhotoConflictPlacement';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { documentTabHasUnsavedWork, useProjectCollectionSaveStore, useSavedProjectTabIds } from '@/ui/projects/projectCollectionSaveState';
import { getProjectDocumentLink, projectDocumentLink, projectPhotoIsStale, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { isProjectPhotoConflictMessage, PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';

const PRIMARY_SAVE_CLASS = 'focus-ring inline-flex h-7 w-fit items-center rounded bg-action px-2.5 text-[11px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';
const SECONDARY_SAVE_CLASS = 'focus-ring inline-flex h-7 w-fit items-center rounded border border-border bg-panel px-2.5 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

/** Ask's post-Keep save uses the project save path; leaving Ask or opening the hub fences publication. */
export function AskProjectSave({ actions, active }: Readonly<{ actions: CanvasActions | null; active: boolean }>) {
  const noticeOnCanvas = useContext(ProjectPhotoConflictCanvasContext);
  const canvasConflictTarget = useCanvasConflictTarget();
  const document = useEditorStore(state => state.document);
  const editorDirty = useEditorStore(state => state.dirty);
  const tabId = useDocumentTabsStore(state => state.activeTabId);
  const projects = useLibraryStore(state => state.projects);
  const savedProjectTabIds = useSavedProjectTabIds();
  useProjectCollectionSaveStore(state => state.epoch);
  useProjectDocumentLinkStore(state => state.epoch);
  const link = document ? getProjectDocumentLink(document.id) : null;
  const project = projects.find(item => item.id === link?.projectId);
  const ref = project?.documents.find(item => item.id === link?.refId);
  const openableDocs = project?.documents.filter(item => item.source.kind !== 'placeholder') ?? [];
  const currentIndex = ref ? openableDocs.findIndex(item => item.id === ref.id) : -1;
  const nextRef = currentIndex >= 0 && currentIndex + 1 < openableDocs.length ? openableDocs[currentIndex + 1]! : null;
  const [busy, setBusy] = useState(false);
  const [pressed, setPressed] = useState<'save' | 'next' | 'retry' | null>(null);
  const [nextFailed, setNextFailed] = useState<{ refId: string; title: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const owner = useRef(0);
  const running = useRef(false);
  // Buttons use aria-disabled (not native disabled) so the pressed one keeps focus while busy. A save that
  // unmounts the pressed button asks for focus to land on the status line, but only if focus fell to body.
  const statusRef = useRef<HTMLParagraphElement | null>(null);
  const focusStatusAfterSave = useRef(false);
  const [noticeKey, setNoticeKey] = useState(0);
  useLayoutEffect(() => {
    if (!focusStatusAfterSave.current || !statusRef.current) return;
    focusStatusAfterSave.current = false;
    const focused = window.document.activeElement;
    if (focused === null || focused === window.document.body) statusRef.current.focus();
  });
  useEffect(() => {
    const generation = owner; // Counter, not a DOM node: cleanup must bump the same live value.
    generation.current++; setNotice(null); setNextFailed(null);
    return () => { generation.current++; };
  }, [document, active]);
  if (!active || !document || !project || !ref || ref.source.kind === 'placeholder' || !actions) return null;

  const dirtyInProject = !(tabId !== null && savedProjectTabIds.has(tabId))
    && documentTabHasUnsavedWork({ dirty: editorDirty, session: { document } }, projects);
  const stale = isProjectPhotoConflictMessage(notice) || projectPhotoIsStale(document, project, ref);
  if (!dirtyInProject && !stale && !notice) return null;
  const openNextPhoto = async (projectId: string, nextRefId: string) => {
    const latestProject = useLibraryStore.getState().projects.find(item => item.id === projectId);
    const latestNext = latestProject?.documents.find(item => item.id === nextRefId);
    if (!latestProject || !latestNext || latestNext.source.kind === 'placeholder') return false;
    const tabsState = useDocumentTabsStore.getState();
    const existing = projectEditorSession(latestProject.id, latestNext.id, tabsState.tabs, tabsState.activeTabId, useEditorStore.getState().document);
    if (existing) {
      await actions.switchDocumentTab(existing.tabId);
      return true;
    }
    const before = useEditorStore.getState().document;
    let opened = false;
    if (latestNext.source.kind === 'snapshot') {
      opened = (await actions.openLibrarySnapshotInTab(latestNext.source.tileDocumentId, latestNext.title)).opened;
    } else {
      const read = await readLinkedFile(latestNext.source, { prompt: true });
      if (!read.ok && 'error' in read) throw read.error;
      if (read.ok) opened = (await actions.openFileByMode(read.file, 'open', undefined, linkedFileHandle(latestNext.source))).opened;
    }
    const nextDoc = useEditorStore.getState().document;
    if (!opened || !nextDoc || nextDoc === before) return false;
    rememberProjectDocumentLink(nextDoc.id, projectDocumentLink(latestProject.id, latestNext, nextDoc.revision, latestProject.createdAt));
    void useLibraryStore.getState().touchProjectOpened(latestProject.id, latestNext.id);
    return true;
  };
  const save = async (expectedHead?: ProjectPhotoHead, openNextRefId?: string) => {
    if (running.current) return;
    running.current = true; setBusy(true); setNotice(null); setNextFailed(null);
    setPressed(openNextRefId ? 'next' : 'save');
    const ticket = owner.current;
    const mayPublish = () => owner.current === ticket && !useEditorStore.getState().hubOpen;
    try {
      const assessment = await assessProjectSnapshotCapacity(document, 'editable');
      if (owner.current !== ticket) return;
      if (assessment.decision !== 'save-requested') { setNotice(COPY.editableRequired); return; }
      await saveProjectEdit(project.id, ref, document, actions, 'editable', { assertMaySave: mayPublish, expectedHead });
      if (owner.current !== ticket) return;
      if (openNextRefId && !useEditorStore.getState().hubOpen) {
        const openedNext = await openNextPhoto(project.id, openNextRefId).catch(() => false);
        if (openedNext) return;
        if (owner.current === ticket) {
          const title = useLibraryStore.getState().projects.find(item => item.id === project.id)?.documents.find(item => item.id === openNextRefId)?.title ?? '';
          setNextFailed({ refId: openNextRefId, title });
          setNotice(COPY.nextNotOpened(title));
          focusStatusAfterSave.current = true;
        }
        return;
      }
      if (owner.current === ticket) { setNotice(PROJECT_LINKED_COPY.saved); focusStatusAfterSave.current = true; }
    } catch (error) {
      if (owner.current !== ticket) return;
      const message = error instanceof Error ? error.message : '';
      setNotice(isProjectPhotoConflictMessage(message) || message === PROJECT_LINKED_COPY.full || message === PROJECT_LINKED_COPY.changed ? message : PROJECT_LINKED_COPY.failed);
    } finally { running.current = false; setBusy(false); setPressed(null); }
  };
  const retryNext = async (refId: string) => {
    if (running.current) return;
    running.current = true; setBusy(true); setPressed('retry');
    const ticket = owner.current;
    try {
      const opened = await openNextPhoto(project.id, refId).catch(() => false);
      if (opened) return;
      if (owner.current === ticket) setNoticeKey(key => key + 1); // Remount the status line so it is announced again.
    } finally { running.current = false; setBusy(false); setPressed(null); } // A successful open swaps the document and bumps owner; busy must still clear.
  };
  return <section data-ask-project-save="true" className="grid shrink-0 gap-1.5 border-b border-border bg-panel px-3 py-2 text-[11px] text-secondary">
    {dirtyInProject || stale ? <p className="text-primary">{COPY.keptDirty(project.name)}</p> : null}
    {stale && noticeOnCanvas && canvasConflictTarget ? <ProjectPhotoConflictLink className={`${ASK_CONTROL_CLASS} w-fit`} /> : stale ? <ProjectPhotoConflictNotice actions={actions} project={project} photo={ref} document={document} tabId={tabId}
      busy={busy} forced onSaveAsNew={head => { void save(head); }} /> : dirtyInProject ? <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={PRIMARY_SAVE_CLASS} aria-disabled={busy || undefined} onClick={() => { void save(); }}>{busy && pressed === 'save' ? COPY.saving : COPY.saveToProject(project.name)}</button>
        {nextRef ? <button type="button" className={SECONDARY_SAVE_CLASS} aria-disabled={busy || undefined} title={COPY.saveAndNextTooltip} onClick={() => { void save(undefined, nextRef.id); }}>{pressed === 'next' ? COPY.savingNext : COPY.saveAndNext}</button> : null}
      </div> : null}
    {nextFailed ? <div data-ask-save-next-failed="true" className="flex flex-wrap items-center gap-1.5">
      <p key={noticeKey} ref={statusRef} tabIndex={-1} role="status">{notice}</p>
      <button type="button" className={SECONDARY_SAVE_CLASS} aria-disabled={busy || undefined} onClick={() => { void retryNext(nextFailed.refId); }}>{COPY.openNext}</button>
    </div> : notice && !isProjectPhotoConflictMessage(notice) ? <p ref={statusRef} tabIndex={-1} role="status">{notice}</p> : null}
  </section>;
}
