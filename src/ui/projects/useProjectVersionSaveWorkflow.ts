import { refreshProjectPhotoCache, saveProjectEdit } from './saveProjectEdit';
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { Document } from '@/model/Document';
import { loadProjectStrict, MAX_DOCUMENT_VERSIONS, type VersionSaveEvictionOptionsV1 } from '@/lib/library/libraryDb';
import { findVersionToEvictOnSave } from '@/lib/library/libraryVersionActions';
import { isAnyLinkedSource } from '@/lib/library/linkedSource';
import { matchesProjectPhotoHead, projectPhotoHead, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { assessProjectSnapshotCapacity, discardFreshProjectDocumentSnapshotV1 } from '@/lib/library/projectDocuments';
import { formatProjectBytes } from '@/lib/library/projectStats';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import { captureFittingLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { releasedStrokeFinished } from '@/state/releasedStroke';
import { useLibraryStore } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import type { ProjectVersionEvictionSummary } from './ProjectVersionEvictionDialog';
import { projectVersionDescription } from './projectDetailCopy';
import { editableSnapshotDecision } from './projectSnapshotModel';
import { recordProjectDocumentCommit, getProjectDocumentLink } from './projectDocumentLinkage';
import { requestProjectVersionInspection } from './projectVersionInspectionRequest';
import { projectPhotoConflictOrigin } from './projectDocumentLinkState';
import { isProjectPhotoConflictMessage, isUnreadableProjectRefusal, projectPhotoConflictMessage, PROJECT_LINKED_COPY } from './projectLinkedCopy';
import { PROJECT_VERSION_SAVE_COPY as COPY } from './projectVersionSaveCopy';

export interface ProjectVersionSaveView {
  projectId: string; refId: string; projectName: string; title: string; revision: number;
  fidelity: 'editable' | 'flattened';
  phase: 'assessing' | 'confirming' | 'confirming-eviction' | 'capturing' | 'attaching' | 'saved' | 'stale-head' | 'not-attached' | 'blocked' | 'unconfirmed';
  message: string; tileDocumentId?: string;
  evictingVersion?: ProjectVersionEvictionSummary;
}
interface WorkPorts { claim: () => (() => void) | null; }
interface VersionFocusClaim {
  layer: WeakRef<HTMLElement>;
  settled: boolean;
  stop: () => void;
}
interface VersionOwner {
  expectedHead: ProjectPhotoHead; projectCreatedAt: number;
  active: boolean; reserved: boolean; running: boolean; dispatched: boolean;
  document: WeakRef<Document>;
  history: WeakRef<ReturnType<typeof useEditorStore.getState>['history']>;
  epoch: number; captureSnapshot: WeakRef<CanvasActions['captureLibrarySnapshot']>; opener: WeakRef<HTMLButtonElement>;
  view: ProjectVersionSaveView;
  releaseWork: (() => void) | null;
  focus: VersionFocusClaim | null;
  unsubscribe: () => void;
  current: () => boolean;
}
function dockVisible(state: ReturnType<typeof useEditorStore.getState>): boolean {
  return !state.hubOpen && state.experienceMode === 'pro' && !state.zenMode && !state.collapsedPanels.project;
}
function terminal(view: ProjectVersionSaveView): boolean {
  return view.phase === 'saved' || view.phase === 'stale-head' || view.phase === 'not-attached' || view.phase === 'blocked' || view.phase === 'unconfirmed';
}
function focusUnclaimed(page: HTMLElement['ownerDocument']): boolean {
  const active = page.activeElement;
  return !active || !active.isConnected || active === page.body || active === page.documentElement
    || active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]') !== null;
}
function focusTargetVisible(target: HTMLElement): boolean {
  return target.isConnected && target.getClientRects().length > 0
    && target.closest('[hidden], [inert], [aria-hidden="true"], [data-gimpshop-focus-layer="true"][data-state="closed"]') === null;
}

/** Native capture owns bytes; this workflow retains only weak source witnesses and outcome metadata. */
export function useProjectVersionSaveWorkflow(actions: CanvasActions | null, work: WorkPorts, host: RefObject<HTMLDivElement>) {
  const mounted = useRef(false);
  const owner = useRef<VersionOwner | null>(null);
  const resultRef = useRef<HTMLElement>(null);
  const ports = useRef({ actions, work });
  ports.current = { actions, work };
  const [view, setView] = useState<ProjectVersionSaveView | null>(null);

  const release = useCallback((attempt: VersionOwner) => {
    if (!attempt.reserved) return;
    attempt.reserved = false;
    const finish = attempt.releaseWork;
    attempt.releaseWork = null;
    finish?.();
  }, []);
  const retireFocus = useCallback((attempt: VersionOwner) => {
    const claim = attempt.focus;
    attempt.focus = null;
    claim?.stop();
  }, []);
  const retire = useCallback((attempt: VersionOwner) => {
    retireFocus(attempt);
    attempt.active = false; attempt.unsubscribe();
    const owned = owner.current === attempt;
    if (!attempt.running) {
      release(attempt);
      if (owned) owner.current = null;
    }
    if (mounted.current && owned) setView(null);
  }, [release, retireFocus]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (owner.current) retire(owner.current);
    };
  }, [retire]);
  const captureSnapshot = actions?.captureLibrarySnapshot;
  useLayoutEffect(() => {
    const attempt = owner.current;
    if (attempt && attempt.captureSnapshot.deref() !== captureSnapshot) {
      retire(attempt);
    }
  }, [captureSnapshot, retire]);

  // Settlement waits for the rendered result and enabled opener; a newer claim wins permanently.
  useLayoutEffect(() => {
    const attempt = owner.current;
    const claim = attempt?.focus;
    if (!attempt || !claim?.settled || attempt.reserved || !terminal(attempt.view) || view !== attempt.view) return;
    const page = attempt.opener.deref()?.ownerDocument;
    const window = page?.defaultView;
    if (!page || !window || !attempt.current()) { retireFocus(attempt); return; }
    const stop = claim.stop;
    const frame = window.requestAnimationFrame(() => {
      if (attempt.focus !== claim || !attempt.current()) return;
      if (!page.hasFocus() || page.visibilityState === 'hidden' || !focusUnclaimed(page)) { retireFocus(attempt); return; }
      const result = resultRef.current;
      const opener = attempt.opener.deref();
      const target = result && focusTargetVisible(result) ? result
        : opener && !opener.disabled && focusTargetVisible(opener) ? opener : null;
      retireFocus(attempt);
      target?.focus({ preventScroll: true });
    });
    claim.stop = () => { window.cancelAnimationFrame(frame); stop(); };
    return () => { window.cancelAnimationFrame(frame); claim.stop = stop; };
  });

  const publish = (attempt: VersionOwner, next: ProjectVersionSaveView) => {
    if (!attempt.current()) return;
    attempt.view = next; setView(next);
  };
  const capture = async (
    attempt: VersionOwner,
    fidelity: 'editable' | 'flattened',
    evictionOptions?: VersionSaveEvictionOptionsV1,
  ) => {
    if (!attempt.current()) return;
    const document = attempt.document.deref();
    const captureSnapshot = attempt.captureSnapshot.deref();
    if (!document || !captureSnapshot) return;
    publish(attempt, { ...attempt.view, fidelity, phase: 'capturing', message: COPY.capturing, evictingVersion: undefined });
    const linkedRef = useLibraryStore.getState().projects.find(project => project.id === attempt.view.projectId)?.documents.find(ref => ref.id === attempt.view.refId);
    if (linkedRef && isAnyLinkedSource(linkedRef.source) && ports.current.actions) {
      const ref = await saveProjectEdit(attempt.view.projectId, linkedRef, document, ports.current.actions, fidelity,
        { expectedHead: attempt.expectedHead, assertMaySave: attempt.current });
      publish(attempt, { ...attempt.view, phase: 'saved', message: COPY.saved(ref.versions?.length ?? 0) });
      return;
    }
    const captureRequest = {
      documentId: document.id, expectedDocument: document, expectedRevision: attempt.view.revision,
    };
    const snapshotComposite = ports.current.actions?.snapshotComposite;
    const thumbnail = snapshotComposite
      ? await captureFittingLibraryThumbnail(async () => {
          const thumb = await snapshotComposite({ maxEdge: STORED_PICTURE_EDGE, ...captureRequest });
          return thumb?.dataUrl ?? null;
        })
      : null;
    if (!attempt.current()) return;
    const saved = await captureSnapshot(fidelity, { ...captureRequest, ownedFresh: true });
    let committed = false;
    try {
      if (!attempt.current()) return;
      publish(attempt, { ...attempt.view, phase: 'attaching', message: COPY.attaching, tileDocumentId: saved.tileDocumentId });
      attempt.dispatched = true;
      const nextPayload = {
        ...saved, width: document.width, height: document.height,
        layerCount: document.layers.length, revision: attempt.view.revision,
        ...(thumbnail !== null ? { thumbnail } : {}),
      };
      const store = useLibraryStore.getState();
      const expected = { expectedHead: attempt.expectedHead, expectedProjectCreatedAt: attempt.projectCreatedAt, assertMaySave: attempt.current };
      // Only the confirmed capacity choices can remove or pin a version.
      const result = evictionOptions
        ? await store.pushDocumentVersion(attempt.view.projectId, attempt.view.refId, nextPayload, { ...evictionOptions, ...expected })
        : await store.pushDocumentVersionIfCapacity(attempt.view.projectId, attempt.view.refId, nextPayload, { mode: 'archive-head', ...expected });
      committed = result?.status === 'changed';
      if (result?.status === 'changed') {
        const ref = result.project.documents.find(candidate => candidate.id === attempt.view.refId);
        const attached = ref?.source.kind === 'snapshot' && ref.source.tileDocumentId === saved.tileDocumentId;
        if (attached) recordProjectDocumentCommit(document, result.project, ref);
        publish(attempt, { ...attempt.view, phase: attached ? 'saved' : 'unconfirmed',
          message: attached ? COPY.saved(ref.versions?.length ?? 0) : COPY.unconfirmed });
        return;
      }
      const fresh = result?.status === 'no-op' ? result.project
        : result?.status === 'refused' && result.reason === 'head-moved' ? await loadProjectStrict(attempt.view.projectId) : null;
      if (fresh) {
        refreshProjectPhotoCache(fresh);
        const ref = fresh.documents.find(item => item.id === attempt.view.refId);
        if (!matchesProjectPhotoHead(ref, attempt.expectedHead)) {
          throw new Error(ref ? projectPhotoConflictMessage(projectPhotoConflictOrigin(fresh, ref, document)) : PROJECT_LINKED_COPY.stalePhoto);
        }
      }
      publish(attempt, { ...attempt.view, phase: 'not-attached', message: COPY.notAttached });
    } finally {
      if (!committed) await discardFreshProjectDocumentSnapshotV1(saved);
    }
  };
  const checkEvictionBeforeCapture = async (
    attempt: VersionOwner,
    fidelity: 'editable' | 'flattened',
    evictionOptions?: VersionSaveEvictionOptionsV1,
  ) => {
    if (!attempt.current()) return;
    const project = useLibraryStore.getState().projects.find(candidate => candidate.id === attempt.view.projectId);
    const linkedRef = project?.documents.find(ref => ref.id === attempt.view.refId);
    if (project && linkedRef && !matchesProjectPhotoHead(linkedRef, attempt.expectedHead)) {
      throw new Error(projectPhotoConflictMessage(projectPhotoConflictOrigin(project, linkedRef, attempt.document.deref() ?? null)));
    }
    if (!evictionOptions) {
      const liveRef = useLibraryStore.getState().projects
        .find(candidate => candidate.id === attempt.view.projectId)
        ?.documents.find(candidate => candidate.id === attempt.view.refId);
      const evicting = liveRef ? findVersionToEvictOnSave(liveRef, MAX_DOCUMENT_VERSIONS) : null;
      if (evicting && liveRef) {
        const newestFirst = [...(liveRef.versions ?? [])].sort((a, b) => b.savedAt - a.savedAt);
        const position = Math.max(1, newestFirst.findIndex(v => v.id === evicting.id) + 1);
        const description = projectVersionDescription(evicting, position, newestFirst.length);
        rememberDialogOpener(attempt.opener.deref() ?? null);
        publish(attempt, {
          ...attempt.view,
          fidelity,
          phase: 'confirming-eviction',
          message: COPY.confirmingEviction,
          evictingVersion: {
            id: evicting.id,
            description,
            bytesLabel: formatProjectBytes(evicting.estimatedBytes),
          },
        });
        return;
      }
    }
    await capture(attempt, fidelity, evictionOptions);
  };
  const run = async (
    attempt: VersionOwner,
    flattened: boolean,
    evictionOptions?: VersionSaveEvictionOptionsV1,
  ) => {
    attempt.running = true;
    try {
      if (flattened) { await checkEvictionBeforeCapture(attempt, 'flattened', evictionOptions); return; }
      if (evictionOptions) { await checkEvictionBeforeCapture(attempt, attempt.view.fidelity, evictionOptions); return; }
      if (!attempt.current()) return;
      const document = attempt.document.deref();
      if (!document) return;
      const decision = editableSnapshotDecision(await assessProjectSnapshotCapacity(document, 'editable'));
      if (!attempt.current()) return;
      if (decision.kind === 'confirm-flattened') {
        rememberDialogOpener(attempt.opener.deref() ?? null);
        publish(attempt, { ...attempt.view, phase: 'confirming', message: COPY.confirming });
      } else if (decision.kind === 'blocked') {
        publish(attempt, { ...attempt.view, phase: 'blocked', message: `${COPY.blocked} ${decision.message.slice(0, 1024)}` });
      } else await checkEvictionBeforeCapture(attempt, 'editable');
    } catch (error) {
      if (error instanceof Error && isProjectPhotoConflictMessage(error.message)) {
        publish(attempt, { ...attempt.view, phase: 'stale-head', message: error.message });
        return;
      }
      if (isUnreadableProjectRefusal(error)) {
        publish(attempt, { ...attempt.view, phase: 'blocked', message: PROJECT_LINKED_COPY.unreadableProject });
        return;
      }
      publish(attempt, { ...attempt.view, phase: attempt.dispatched ? 'unconfirmed' : 'blocked',
        message: attempt.dispatched ? COPY.unconfirmed : COPY.failed });
    } finally {
      attempt.running = false;
      if (attempt.focus) attempt.focus.settled = true;
      const awaitingConfirmation = attempt.view.phase === 'confirming' || attempt.view.phase === 'confirming-eviction';
      if (!attempt.active || !awaitingConfirmation) release(attempt);
      if (!attempt.active && owner.current === attempt) owner.current = null;
    }
  };
  const begin = (project: LibraryProject, ref: LibraryDocumentRef, opener: HTMLButtonElement) => {
    if (hasPendingRasterCommit()) { void releasedStrokeFinished().then(() => { begin(project, ref, opener); }); return; }
    const state = useEditorStore.getState();
    const document = state.document;
    const sourceActions = ports.current.actions;
    const link = document ? getProjectDocumentLink(document.id) : null;
    const library = useLibraryStore.getState();
    const sheet = host.current?.closest('[data-narrow-panel-sheet]');
    if (!mounted.current || owner.current?.reserved || !document || !sourceActions || !dockVisible(state)
      || useCreativeStudioLayoutStore.getState().open || library.cullRequest || library.projectAutomationProjectId
      || (sheet && sheet.getAttribute('data-narrow-panel-sheet') !== 'open')
      || link?.projectId !== project.id || link.refId !== ref.id || ref.source.kind === 'placeholder'
      || library.projects.find(candidate => candidate.id === project.id)?.documents.find(candidate => candidate.id === ref.id) !== ref) return;
    const head = link.head ?? projectPhotoHead(ref);
    if (!head) return;
    const releaseWork = ports.current.work.claim();
    if (!releaseWork) return;
    if (owner.current) retire(owner.current);
    const attempt: VersionOwner = { expectedHead: head, projectCreatedAt: link.projectCreatedAt ?? project.createdAt,
      active: true, reserved: true, running: false, dispatched: false,
      document: new WeakRef(document), history: new WeakRef(state.history), epoch: state.documentReplacementEpoch,
      captureSnapshot: new WeakRef(sourceActions.captureLibrarySnapshot), opener: new WeakRef(opener), unsubscribe: () => {}, current: () => false,
      releaseWork, focus: null,
      view: { projectId: project.id, refId: ref.id, projectName: project.name.slice(0, 256), title: ref.title.slice(0, 256),
        revision: document.revision, fidelity: 'editable', phase: 'assessing', message: COPY.assessing } };
    owner.current = attempt;
    const observer = sheet ? new MutationObserver(records => {
      if (records.some(record => record.oldValue !== 'open') || sheet.getAttribute('data-narrow-panel-sheet') !== 'open') retire(attempt);
    }) : null;
    if (observer && sheet) observer.observe(sheet, { attributes: true, attributeFilter: ['data-narrow-panel-sheet'], attributeOldValue: true });
    attempt.current = () => {
      if (!mounted.current || owner.current !== attempt || !attempt.active) return false;
      const live = useEditorStore.getState();
      const linked = live.document ? getProjectDocumentLink(live.document.id) : null;
      const currentLibrary = useLibraryStore.getState();
      if (!dockVisible(live) || useCreativeStudioLayoutStore.getState().open
        || currentLibrary.cullRequest || currentLibrary.projectAutomationProjectId
        || live.document !== attempt.document.deref() || live.document?.revision !== attempt.view.revision
        || live.history !== attempt.history.deref() || live.documentReplacementEpoch !== attempt.epoch
        || ports.current.actions?.captureLibrarySnapshot !== attempt.captureSnapshot.deref()
        || linked?.projectId !== attempt.view.projectId || linked.refId !== attempt.view.refId
        || (sheet && sheet.getAttribute('data-narrow-panel-sheet') !== 'open')
        || observer?.takeRecords().some(record => record.oldValue !== 'open')) { retire(attempt); return false; }
      return true;
    };
    const offEditor = useEditorStore.subscribe((next, previous) => {
      if (!dockVisible(next) || !dockVisible(previous) || next.showPanels !== previous.showPanels
        || next.document !== previous.document || next.history !== previous.history
        || next.documentReplacementEpoch !== previous.documentReplacementEpoch) retire(attempt);
      else attempt.current();
    });
    const offLibrary = useLibraryStore.subscribe((next, previous) => {
      if (next.cullRequest || previous.cullRequest || next.projectAutomationProjectId || previous.projectAutomationProjectId) retire(attempt);
      else attempt.current();
    });
    const offStudio = useCreativeStudioLayoutStore.subscribe((next, previous) => { if (next.open || previous.open) retire(attempt); });
    attempt.unsubscribe = () => { offEditor(); offLibrary(); offStudio(); observer?.disconnect(); };
    setView(attempt.view);
    void run(attempt, false);
  };
  const confirm = (shown: ProjectVersionSaveView) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || shown.phase !== 'confirming' || attempt.running || !attempt.current()) return;
    retireFocus(attempt);
    const page = attempt.opener.deref()?.ownerDocument;
    const layer = page?.activeElement?.closest('[data-gimpshop-focus-layer="true"][role="alertdialog"][data-state="open"]');
    if (page?.hasFocus() && page.visibilityState !== 'hidden' && layer instanceof HTMLElement) {
      const claim: VersionFocusClaim = { layer: new WeakRef(layer), settled: false, stop: () => {} };
      attempt.focus = claim;
      const cancel = () => retireFocus(attempt);
      const onFocus = (event: FocusEvent) => {
        if (!(event.target instanceof Node) || !claim.layer.deref()?.contains(event.target)) {
          if (!focusUnclaimed(page)) cancel();
        }
      };
      const onVisibility = () => { if (page.visibilityState === 'hidden') cancel(); };
      page.addEventListener('focusin', onFocus, true);
      page.addEventListener('pointerdown', cancel, true);
      page.addEventListener('keydown', cancel, true);
      page.addEventListener('click', cancel, true);
      page.addEventListener('visibilitychange', onVisibility);
      page.defaultView?.addEventListener('blur', cancel);
      claim.stop = () => {
        page.removeEventListener('focusin', onFocus, true);
        page.removeEventListener('pointerdown', cancel, true);
        page.removeEventListener('keydown', cancel, true);
        page.removeEventListener('click', cancel, true);
        page.removeEventListener('visibilitychange', onVisibility);
        page.defaultView?.removeEventListener('blur', cancel);
      };
    }
    attempt.view = { ...shown, fidelity: 'flattened', phase: 'assessing', message: COPY.assessing };
    setView(attempt.view);
    void run(attempt, true);
  };
  const resolveEviction = (shown: ProjectVersionSaveView, mode: 'pin' | 'replace') => {
    const attempt = owner.current;
    const evicting = shown.evictingVersion;
    if (!attempt || attempt.view !== shown || shown.phase !== 'confirming-eviction' || !evicting || attempt.running || !attempt.current()) return;
    retireFocus(attempt);
    attempt.view = { ...shown, phase: 'capturing', message: COPY.capturing, evictingVersion: undefined };
    setView(attempt.view);
    void run(
      attempt,
      shown.fidelity === 'flattened',
      mode === 'pin' ? { pinVersionId: evicting.id } : { allowEvictVersionId: evicting.id },
    );
  };
  const keepForeverAndSave = (shown: ProjectVersionSaveView) => resolveEviction(shown, 'pin');
  const replaceOldestAndSave = (shown: ProjectVersionSaveView) => resolveEviction(shown, 'replace');
  const retry = (shown: ProjectVersionSaveView) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || shown.phase !== 'blocked' || attempt.running || !attempt.current()) return;
    if (!attempt.reserved) {
      const releaseWork = ports.current.work.claim();
      if (!releaseWork) return;
      attempt.releaseWork = releaseWork;
      attempt.reserved = true;
    }
    attempt.view = { ...shown, fidelity: 'editable', phase: 'assessing', message: COPY.assessing, evictingVersion: undefined };
    setView(attempt.view);
    void run(attempt, false);
  };
  const dismiss = (shown: ProjectVersionSaveView, focusOwner?: HTMLElement) => {
    const attempt = owner.current;
    if (attempt && attempt.view === shown && !attempt.running) {
      const opener = attempt.opener.deref();
      if (focusOwner && attempt.current() && opener?.isConnected && !opener.disabled
        && focusOwner.ownerDocument.activeElement === focusOwner) opener.focus();
      retire(attempt);
    }
  };
  const viewVersions = (shown: ProjectVersionSaveView) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || !terminal(shown) || !attempt.current()) return;
    if (!requestProjectVersionInspection(shown.projectId, shown.refId)) {
      publish(attempt, { ...shown, message: `${shown.message} ${COPY.unavailable}` });
    }
  };
  return { view, resultRef, begin, confirm, keepForeverAndSave, replaceOldestAndSave, retry, dismiss, viewVersions };
}
