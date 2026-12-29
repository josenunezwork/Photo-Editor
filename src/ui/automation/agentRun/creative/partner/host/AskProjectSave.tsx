import { readAskSetHeldRun, recordAskSetHeldFix } from '@/ui/automation/agentRun/creative/partner/askSetHeldFix';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { linkedFileHandle, readLinkedFile } from '@/lib/library/linkedSource';
import { ProjectPhotoConflictCanvasContext, ProjectPhotoConflictLink, ProjectPhotoConflictNotice, useCanvasConflictTarget } from '@/ui/projects/projectPhotoConflictPlacement';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { documentTabHasUnsavedWork, useProjectCollectionSaveStore, useSavedProjectTabIds } from '@/ui/projects/projectCollectionSaveState';
import { getProjectDocumentLink, projectDocumentLink, projectPhotoIsStale, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { canAddDocumentTab } from '@/lib/document/documentTabs';
import { projectEditorSession, projectUnsavedPhotoIds } from '@/ui/projects/projectEditorSession';
import { useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { isProjectPhotoConflictMessage, PROJECT_LINKED_COPY, projectLinkedFailureMessage } from '@/ui/projects/projectLinkedCopy';
import { OPEN_PROJECTS_FOR_STORAGE, StorageFullError } from '@/lib/platform/storageFullCopy';
import { openProjectHub, openProjectsForStorage } from '@/lib/shell/projectHub';
import { requestShopReady } from '@/lib/shell/shopReadyState';
import { requestProjectMethods } from '@/ui/projects/projectMethodsRequest';
import { useProjectSavedLookLabel } from '@/ui/projects/useProjectSavedLookLabel';
import { finishPhotoInProjectGoThrough, stepProjectGoThrough, useProjectGoThroughVersion } from './projectGoThroughSteps';
import { nextProjectPhoto } from './nextProjectPhoto';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_QUIET_ACTION_CLASS } from '@/ui/automation/agentRun/creative/partner/askConversationStyle';
import { AskKeptSeatContext, AskKeptSeatReport } from '@/ui/automation/agentRun/creative/partner/askKeptStep';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';
import {
  formatNextNotOpened,
  linkedReadFailureReason,
  PHOTO_WORK_WAIT_COPY,
  readNewestNoticeSince,
  readRunningPhotoWork,
  snapshotVisibleNotices,
  waitForRunningPhotoWork,
  type RunningPhotoWorkKind,
} from './waitForRunningPhotoWork';

// Quiet words on the thread's line, not boxed buttons: the line sits among the thread's other quiet actions.
const SECONDARY_SAVE_CLASS = `${ASK_QUIET_ACTION_CLASS} w-fit`;

/**
 * Ask's post-Keep save uses the project save path; leaving Ask or opening the hub fences publication. `otherwise` is
 * the thread's own note ("This conversation is not saved on this device."), drawn only while there is no save line: the note under
 * a turn is one quiet line, never the save line plus a second note.
 */
export function AskProjectSave({ actions, active, otherwise = null }: Readonly<{ actions: CanvasActions | null; active: boolean; otherwise?: ReactNode }>) {
  const noticeOnCanvas = useContext(ProjectPhotoConflictCanvasContext);
  // Under the kept row the sentence and both buttons are handed to it (askKeptStep.ts); notices stay here.
  const { seated } = useContext(AskKeptSeatContext);
  const canvasConflictTarget = useCanvasConflictTarget();
  const document = useEditorStore(state => state.document);
  const hubOpen = useEditorStore(state => state.hubOpen);
  const editorDirty = useEditorStore(state => state.dirty);
  const tabId = useDocumentTabsStore(state => state.activeTabId);
  const projects = useLibraryStore(state => state.projects);
  const savedProjectTabIds = useSavedProjectTabIds();
  useProjectCollectionSaveStore(state => state.epoch);
  useProjectDocumentLinkStore(state => state.epoch);
  const followingId = useProjectDocumentLinkStore(state => state.followingId);
  useProjectGoThroughVersion();
  const link = document ? getProjectDocumentLink(document.id) : null;
  const project = projects.find(item => item.id === link?.projectId);
  const ref = project?.documents.find(item => item.id === link?.refId);
  const savedLook = useProjectSavedLookLabel(active && !hubOpen && document && project && ref && ref.source.kind !== 'placeholder' ? project.id : null);
  // Import order is not an order the person has seen: the next photo is the next one in the project's grid.
  const nextRef = project && ref ? nextProjectPhoto(project, ref.id) : null;
  const [busy, setBusy] = useState(false);
  const [waitingKind, setWaitingKind] = useState<RunningPhotoWorkKind | null>(null);
  const [pressed, setPressed] = useState<'save' | 'next' | 'retry' | null>(null);
  const [nextFailed, setNextFailed] = useState<{ refId: string; title: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState(false);
  const owner = useRef(0);
  const running = useRef(false);
  const waitingForWork = useRef(false);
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
  const documentId = document?.id ?? null;
  useEffect(() => {
    const generation = owner; // Counter, not a DOM node: cleanup must bump the same live value.
    generation.current++; setNotice(null); setStorageFull(false); setNextFailed(null);
    return () => { generation.current++; };
  }, [documentId, active]);
  useEffect(() => {
    // While waiting for an in-flight edit on this same photo, the new document revision is the result we are waiting to save.
    if (waitingForWork.current) return;
    if (running.current) { owner.current++; return; }
    setNotice(null); setStorageFull(false); setNextFailed(null);
  }, [document]);
  // The project page is not the photo: its save line stays with the photo it saves.
  if (!active || hubOpen || !document || !project || !ref || ref.source.kind === 'placeholder' || !actions) return otherwise;

  const dirtyInProject = !(tabId !== null && savedProjectTabIds.has(tabId))
    && documentTabHasUnsavedWork({ dirty: editorDirty, session: { document } }, projects);
  const stale = isProjectPhotoConflictMessage(notice) || projectPhotoIsStale(document, project, ref);
  // Stale with nothing unsaved here: the notice on the canvas says it, and there is no save to review.
  if (followingId === document.id || !dirtyInProject && !notice) return otherwise;
  const openNextPhoto = async (projectId: string, fromRefId: string, nextRefId: string): Promise<{ readonly opened: true } | { readonly opened: false; readonly reason?: string }> => {
    const latestProject = useLibraryStore.getState().projects.find(item => item.id === projectId);
    const latestNext = latestProject?.documents.find(item => item.id === nextRefId);
    if (!latestProject || !latestNext || latestNext.source.kind === 'placeholder') return { opened: false };
    const tabsState = useDocumentTabsStore.getState();
    const editorState = useEditorStore.getState();
    const existing = projectEditorSession(latestProject.id, latestNext.id, tabsState.tabs, tabsState.activeTabId, editorState.document);
    const step = stepProjectGoThrough(latestProject, fromRefId, latestNext.id);
    let opened = false;
    try {
      if (existing) {
        const hasUnsaved = projectUnsavedPhotoIds(latestProject, tabsState.tabs, tabsState.activeTabId, editorState.document, editorState.dirty).has(latestNext.id);
        let switchReason: string | undefined;
        await actions.switchDocumentTab(existing.tabId, (observation) => {
          if (observation.phase === 'settled' && observation.outcome.reason) switchReason = observation.outcome.reason;
        });
        if (useDocumentTabsStore.getState().activeTabId !== existing.tabId || useEditorStore.getState().document?.id !== existing.document.id) {
          return { opened: false, reason: switchReason };
        }
        opened = true;
        if (!hasUnsaved && step.inGoThrough) requestShopReady();
        return { opened: true };
      }
      const before = editorState.document;
      if (step.inGoThrough && !canAddDocumentTab(tabsState.tabs) && actions.closeDocumentTab) {
        const unsaved = projectUnsavedPhotoIds(latestProject, tabsState.tabs, tabsState.activeTabId, before, editorState.dirty);
        // Project-saved tabs keep `tab.dirty === true` alongside a save receipt; check unsaved work, not `tab.dirty`.
        const cleanTab = tabsState.tabs.find(tab => {
          if (tab.id === tabsState.activeTabId || !tab.session?.document || documentTabHasUnsavedWork(tab, [latestProject])) return false;
          const tabLink = getProjectDocumentLink(tab.session.document.id);
          return tabLink?.projectId === latestProject.id && !unsaved.has(tabLink.refId);
        });
        if (cleanTab) await actions.closeDocumentTab(cleanTab.id);
      }
      let reason: string | undefined;
      if (latestNext.source.kind === 'snapshot') {
        const result = await actions.openLibrarySnapshotInTab(latestNext.source.tileDocumentId, latestNext.title);
        opened = result.opened;
        if (!result.opened) reason = result.reason;
      } else {
        const read = await readLinkedFile(latestNext.source, { mustBe: latestNext, prompt: true });
        if (!read.ok) {
          return { opened: false, reason: linkedReadFailureReason(read) };
        }
        const noticesBeforeOpen = snapshotVisibleNotices();
        opened = (await actions.openFileByMode(read.file, 'open', { checkOpenRasterAppearance: false }, linkedFileHandle(latestNext.source))).opened;
        if (!opened) reason = readNewestNoticeSince(noticesBeforeOpen)?.message;
      }
      const nextDoc = useEditorStore.getState().document;
      if (!opened || !nextDoc || nextDoc === before) {
        opened = false;
        return { opened: false, reason };
      }
      rememberProjectDocumentLink(nextDoc.id, projectDocumentLink(latestProject.id, latestNext, nextDoc.revision, latestProject.createdAt));
      void useLibraryStore.getState().touchProjectOpened(latestProject.id, latestNext.id);
      if (step.inGoThrough) requestShopReady();
      return { opened: true };
    } finally {
      step.settle(opened);
    }
  };
  const save = async (expectedHead?: ProjectPhotoHead, openNextRefId?: string) => {
    if (running.current) return;
    running.current = true; setBusy(true); setNotice(null); setStorageFull(false); setNextFailed(null);
    setPressed(openNextRefId ? 'next' : 'save');
    const ticket = owner.current;
    try {
      const workKind = readRunningPhotoWork();
      if (workKind !== null) {
        waitingForWork.current = true;
        setWaitingKind(workKind);
        setNotice(workKind === 'fill' ? PHOTO_WORK_WAIT_COPY.waitingForFill : PHOTO_WORK_WAIT_COPY.waitingForEdit);
        const waited = await waitForRunningPhotoWork(document, () => owner.current === ticket);
        waitingForWork.current = false;
        setWaitingKind(null);
        if (owner.current !== ticket || waited.status === 'abandoned') return;
        if (waited.status === 'cancelled' || waited.status === 'failed') {
          setNotice(waited.reason);
          setNoticeKey(key => key + 1);
          return;
        }
        setNotice(null);
      }
      // Read the photo fresh after waiting so the newly finished edit is what gets saved.
      const saveDoc = useEditorStore.getState().document;
      const saveLink = saveDoc ? getProjectDocumentLink(saveDoc.id) : null;
      const saveProject = saveLink ? useLibraryStore.getState().projects.find(item => item.id === saveLink.projectId) : undefined;
      const saveRef = saveProject?.documents.find(item => item.id === saveLink?.refId);
      if (!saveDoc || saveDoc.id !== document.id || !saveProject || !saveRef || saveRef.source.kind === 'placeholder') return;
      const mayPublish = () => owner.current === ticket && !useEditorStore.getState().hubOpen && useEditorStore.getState().document === saveDoc;
      const assessment = await assessProjectSnapshotCapacity(saveDoc, 'editable');
      if (owner.current !== ticket) return;
      if (assessment.decision !== 'save-requested') { setNotice(COPY.editableRequired); return; }
      // A held photo saved from Ask is fixed with Ask, as a set-review Keep is (askSetHeldFix.ts). The read uses this
      // render's pre-save project, so it sees the head the run recorded even though it settles after the save.
      const heldRunRead = readAskSetHeldRun(saveProject, saveRef.id);
      const savedRef = await saveProjectEdit(saveProject.id, saveRef, saveDoc, actions, 'editable', { assertMaySave: mayPublish, expectedHead });
      const heldRun = await heldRunRead;
      // The head this save installed, never the store's: a later write of the photo must not be marked fixed.
      if (heldRun) recordAskSetHeldFix(saveProject, heldRun, savedRef);
      if (owner.current !== ticket) return;
      if (openNextRefId && !useEditorStore.getState().hubOpen) {
        const openedNext = await openNextPhoto(saveProject.id, saveRef.id, openNextRefId).catch(() => ({ opened: false as const, reason: undefined }));
        if (openedNext.opened) return;
        if (owner.current === ticket) {
          const title = useLibraryStore.getState().projects.find(item => item.id === saveProject.id)?.documents.find(item => item.id === openNextRefId)?.title ?? '';
          setNextFailed({ refId: openNextRefId, title });
          setNotice(formatNextNotOpened(COPY.nextNotOpened(title), openedNext.reason));
          focusStatusAfterSave.current = true;
        }
        return;
      }
      finishPhotoInProjectGoThrough(saveProject, saveRef.id);
      if (owner.current === ticket) { setNotice(PROJECT_LINKED_COPY.saved); focusStatusAfterSave.current = true; }
    } catch (error) {
      if (owner.current !== ticket) return;
      setStorageFull(error instanceof StorageFullError);
      setNotice(projectLinkedFailureMessage(error));
    } finally { waitingForWork.current = false; running.current = false; setWaitingKind(null); setBusy(false); setPressed(null); }
  };
  const retryNext = async (refId: string) => {
    if (running.current) return;
    running.current = true; setBusy(true); setPressed('retry');
    const ticket = owner.current;
    try {
      const openedNext = await openNextPhoto(project.id, ref.id, refId).catch(() => ({ opened: false as const, reason: undefined }));
      if (openedNext.opened) return;
      if (owner.current === ticket) {
        if (openedNext.reason) {
          const title = nextFailed?.title ?? useLibraryStore.getState().projects.find(item => item.id === project.id)?.documents.find(item => item.id === refId)?.title ?? '';
          setNotice(formatNextNotOpened(COPY.nextNotOpened(title), openedNext.reason));
        }
        setNoticeKey(key => key + 1); // Remount the status line so it is announced again.
      }
    } finally { running.current = false; setBusy(false); setPressed(null); } // A successful open swaps the document and bumps owner; busy must still clear.
  };
  const nextWorkingLabel = waitingKind !== null ? PHOTO_WORK_WAIT_COPY.waitingButton : COPY.savingNext;
  const saveWorkingLabel = waitingKind !== null ? PHOTO_WORK_WAIT_COPY.waitingButton : COPY.saving;
  // Seated under the kept row, the sentence and both buttons are drawn there with these same handlers.
  const handOff = seated && dirtyInProject && !stale ? <AskKeptSeatReport slot="save" value={{
    sentence: COPY.keptDirty(project.name),
    saveAndNext: nextRef ? { label: pressed === 'next' ? nextWorkingLabel : COPY.saveAndNext, title: COPY.saveAndNextTooltip, busy, onPress: () => { void save(undefined, nextRef.id); } } : null,
    save: { label: busy && pressed === 'save' ? saveWorkingLabel : COPY.save, ariaLabel: busy && pressed === 'save' ? saveWorkingLabel : COPY.saveToProject(project.name), busy, onPress: () => { void save(); } },
  }} /> : null;
  if (handOff && !nextFailed && !notice) return handOff;
  // The thread's note: a quiet sentence, then one filled step under it; Ask's header never moves.
  return <>{handOff}<section data-ask-project-save="true" className="mt-1 grid min-w-0 gap-1 px-1 text-[11px] leading-4 text-muted">
    {stale ? <p className="text-primary">{COPY.keptDirty(project.name)}</p> : null}
    {stale && noticeOnCanvas && canvasConflictTarget ? <ProjectPhotoConflictLink className={`${ASK_CONTROL_CLASS} w-fit`} /> : stale ? <ProjectPhotoConflictNotice actions={actions} project={project} photo={ref} document={document} tabId={tabId}
      busy={busy} forced onSaveAsNew={head => { void save(head); }} /> : dirtyInProject && !seated
      // The sentence on its own line, then the step: Save & Next Photo filled with Save quiet beside it, or Save filled alone.
      ? <div data-ask-project-save-line="true" className="grid gap-1">
        <p>{COPY.keptDirty(project.name)}</p>
        <div className="flex items-center gap-2">
          {nextRef ? <button type="button" className={`${ASK_PRIMARY_CLASS} w-fit`} aria-disabled={busy || undefined} aria-busy={pressed === 'next' || undefined} title={COPY.saveAndNextTooltip} onClick={() => { void save(undefined, nextRef.id); }}><SteadyLabel busy={pressed === 'next'} rest={COPY.saveAndNext} working={nextWorkingLabel} /></button> : null}
          <button type="button" className={nextRef ? SECONDARY_SAVE_CLASS : `${ASK_PRIMARY_CLASS} w-fit`} aria-disabled={busy || undefined} aria-busy={(busy && pressed === 'save') || undefined} aria-label={busy && pressed === 'save' ? saveWorkingLabel : COPY.saveToProject(project.name)}
            onClick={() => { void save(); }}><SteadyLabel busy={busy && pressed === 'save'} rest={COPY.save} working={saveWorkingLabel} /></button>
        </div>
      </div> : null}
    {nextFailed ? <div data-ask-save-next-failed="true" className="flex flex-wrap items-center gap-1.5">
      <p key={noticeKey} ref={statusRef} tabIndex={-1} role="status">{notice}</p>
      <button type="button" className={SECONDARY_SAVE_CLASS} aria-disabled={busy || undefined} onClick={() => { void retryNext(nextFailed.refId); }}>{COPY.openNext}</button>
    </div> : notice && !isProjectPhotoConflictMessage(notice) ? (
      storageFull ? <div data-ask-save-storage-full="true" className="flex flex-wrap items-center gap-1.5">
        <p ref={statusRef} tabIndex={-1} role="status">{notice}</p>
        <button type="button" className={SECONDARY_SAVE_CLASS} onClick={() => { openProjectsForStorage(); }}>{OPEN_PROJECTS_FOR_STORAGE}</button>
      </div> : notice === PROJECT_LINKED_COPY.saved && savedLook && !stale ? <div data-ask-save-apply-look="true" className="flex flex-wrap items-center gap-1.5">
        <p ref={statusRef} tabIndex={-1} role="status">{notice}</p>
        <button
          type="button"
          className={SECONDARY_SAVE_CLASS}
          aria-disabled={dirtyInProject || undefined}
          title={dirtyInProject ? COPY.saveBeforeApplyProjectLook : undefined}
          onClick={() => {
            if (dirtyInProject) return;
            const target = {
              section: 'projects' as const,
              projectId: project.id,
              onApplied: () => requestProjectMethods(project.id, { targetPhotoIds: [ref.id] }),
            };
            if (actions.leaveEditorForProjectHub) void actions.leaveEditorForProjectHub(target);
            else openProjectHub(target);
          }}
        >
          {COPY.applyProjectLook}
        </button>
      </div> : <p ref={statusRef} tabIndex={-1} role="status">{notice}</p>
    ) : null}
  </section></>;
}
