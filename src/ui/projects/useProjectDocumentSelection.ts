import { rememberProjectPhotoSelection, subscribeProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ControlledProjectExportResult } from '@/lib/library/batchExport';
import { BatchExportRefusal } from '@/lib/library/batchExportCopy';
import type { ShowNotification } from '@/lib/platform/notifications';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import type { ProjectExportReservation } from './useProjectBatchExportWorkflow';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { documentTabHasUnsavedWork } from './projectCollectionSaveState';
import { getProjectDocumentLink } from './projectDocumentLinkState';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { inProjectTurn, newestProjectChange, newestTakenBackChange, projectChangeUndone, takeUndoLimitNotice, useProjectChanges } from '@/state/projectUndoStack';
import { projectStepRunning } from '@/state/projectLongStep';
import { photosArriving } from '@/lib/library/photosArriving';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { catalogueKeepAllProgress } from './catalogue-flow/catalogueKeepAllState';
import { redoProjectGridChange, UNDO_CARD, undoCard, undoProjectGridChange } from './projectGridUndo';
import type { ProjectUndoWords } from './projectUndoMenu';
import { lastProjectTileSpot, projectTileTarget } from './projectTileSpot';
import { projectTriageFlagging } from './projectTriageActions';
import { flushProjectNotesDraft } from './projectNotesDraftSession';
import type { ProductFamilyUndoPort } from './useProjectGridUndo';
import { isProjectDetailDisclosureFocused, registerProjectDetailEscapeLayer } from './projectDetailEscape';
import { captureProjectDocumentTargets, isCleanMarkResult, isRetryableProjectDocumentOutcome, projectDocumentFailureMessage, projectExportFailureMessage, runProjectDocumentBatch, type ProjectDocumentBatchOperation,
  type ProjectDocumentBatchResult, type ProjectDocumentOutcome, type ProjectDocumentTarget } from './projectDocumentBatch';

export type ProjectSelectionExport = (refs: readonly LibraryDocumentRef[], reservation: ProjectExportReservation,
  progress: (done: number) => void) => Promise<(ControlledProjectExportResult & { folderName?: string }) | null>;

const PROJECT_SELECTION_SAMPLE_MIN = 3;
const PROJECT_SELECTION_SAMPLE_MAX = 25;

/** Default representative sample size: ~10% of shown photos, clamped to [3, 25] (and at most `total`). */
export function defaultProjectSampleCount(total: number): number {
  if (total <= 0) return 0;
  return Math.min(total, Math.min(PROJECT_SELECTION_SAMPLE_MAX, Math.max(PROJECT_SELECTION_SAMPLE_MIN, Math.ceil(total / 10))));
}

/** Deterministic, evenly spaced sample of photo ids across `shown` from first to last. */
export function sampleProjectPhotoIds(
  shown: readonly LibraryDocumentRef[],
  count: number = defaultProjectSampleCount(shown.length),
): string[] {
  const target = Math.max(0, Math.min(shown.length, Math.floor(count)));
  if (target === 0) return [];
  if (target >= shown.length) return shown.map(ref => ref.id);
  if (target === 1) return [shown[0]!.id];
  const ids: string[] = [];
  for (let i = 0; i < target; i += 1) {
    const index = Math.floor((i * (shown.length - 1)) / (target - 1));
    ids.push(shown[index]!.id);
  }
  return ids;
}


interface BatchOwner { projectId: string; active: boolean; }
interface SelectionWorkPorts {
  /** `quick` work is a single mark or Undo: the page takes it without showing itself busy unless it runs long. */
  claim: (quick?: boolean) => boolean;
  release: () => void;
  busy: () => boolean;
  families?: RefObject<ProductFamilyUndoPort>;
  /** With no step left to undo: where a Keep is undone, for it is a step only until the project is left or reloaded. */
  undoElsewhere?: () => string | null;
  /** Where an answer to Undo is shown while the page has no status row for it; null when it has one. */
  noticeCard?: () => ShowNotification | null;
  /** For an answer that holds a choice, which the status row cannot. */
  notify?: ShowNotification;
}

function isLibraryDetail(projectId: string, library: ReturnType<typeof useLibraryStore.getState>): boolean {
  return library.hubSection === 'projects'
    && library.hubProjectId === projectId && library.cullRequest === null && library.projectAutomationProjectId === null && library.projects.some(project => project.id === projectId);
}
function isProjectDetail(projectId: string): boolean {
  return useEditorStore.getState().hubOpen && isLibraryDetail(projectId, useLibraryStore.getState());
}

function gridFocusTarget(pane: Element | null): HTMLElement | null {
  return pane?.querySelector<HTMLElement>('[data-project-photo-target][tabindex="0"]')
    ?? pane?.querySelector<HTMLElement>('[data-project-detail-back]')
    ?? null;
}

function selectionEscapeFocusTarget(origin: Element): HTMLElement | null {
  return origin.closest('[data-project-doc-tile]')?.querySelector<HTMLElement>('[data-project-photo-target]')
    ?? gridFocusTarget(origin.closest('[data-project-detail]'));
}

function restoredSelection(projectId: string, documents: readonly LibraryDocumentRef[]) {
  const saved = readProjectGridView(projectId);
  const activeDocument = useEditorStore.getState().document;
  const activeLink = activeDocument ? getProjectDocumentLink(activeDocument.id) : undefined;
  // Double-clicking a tile leaves a 1-photo selection outside Select Photos mode;
  // returning from a clean saved edit of that photo should not auto-expand the Selection Bar.
  const returningFromCleanSinglePhoto = !saved.selectionMode
    && saved.selected.length === 1
    && activeDocument !== null
    && activeLink?.projectId === projectId
    && activeLink.refId === saved.selected[0]
    && !documentTabHasUnsavedWork(
      { dirty: useEditorStore.getState().dirty, session: { document: activeDocument } },
      useLibraryStore.getState().projects,
    );
  const available = new Set(documents.map(ref => ref.id));
  const selected = returningFromCleanSinglePhoto ? [] : saved.selected.filter(id => available.has(id));
  const anchorId = selected.length > 0 ? selected[selected.length - 1] ?? null : null;
  return {
    projectId,
    // Select mode with nothing selected (left behind when Escape went to another layer) reopens in browse mode.
    enabled: saved.selectionMode && selected.length > 0,
    ids: new Set(selected),
    anchorId,
    rangeIds: new Set<string>(anchorId ? [anchorId] : []),
  };
}

export function useProjectDocumentSelection(projectId: string, documents: readonly LibraryDocumentRef[], work: SelectionWorkPorts) {
  const inspectionId = useId();
  const inspectionTriggerRef = useRef<HTMLButtonElement>(null);
  const visitRef = useRef(0);
  const turnWork = useRef<{ request: { current: () => boolean; finish: () => void }; users: number } | null>(null);
  const [inspection, setInspection] = useState({ projectId, open: false, visit: 0 });
  const mounted = useRef(false);
  const owner = useRef<BatchOwner | null>(null);
  const ports = useRef(work);
  ports.current = work;
  const shownDocuments = useRef(documents);
  shownDocuments.current = documents;
  const [selection, setSelection] = useState(() => restoredSelection(projectId, documents));
  useEffect(() => {
    if (selection.projectId === projectId) writeProjectGridView(projectId, { selected: [...selection.ids], selectionMode: selection.enabled });
  }, [projectId, selection]);
  useLayoutEffect(() => subscribeProjectReviewPhotos((targetProjectId, ids) => {
    if (targetProjectId !== projectId) return;
    const available = new Set(documents.map(ref => ref.id));
    const selected = ids.filter(id => available.has(id));
    // Ask's scope line hands over an empty list for the whole project: that is browsing, not selecting nothing.
    setSelection({ projectId, enabled: selected.length > 0, ids: new Set(selected), anchorId: selected.at(-1) ?? null,
      rangeIds: new Set<string>() });
  }), [projectId, documents]);
  const [result, setResult] = useState<ProjectDocumentBatchResult | null>(null);
  const [progress, setProgress] = useState<{ projectId: string; done: number; total: number } | null>(null);
  // This page's own removal is running, as opposed to other work holding the reservation.
  const removingRef = useRef(false);
  const [removing, setRemoving] = useState(false);
  const [removal, setRemoval] = useState<{ projectId: string; targets: ProjectDocumentTarget[] } | null>(null);
  // What the shown result changed. Its Undo is offered only while that is the newest change: taking an older one back
  // first would make a later Cmd+Z restore a value from before the result. A removal's line has no Undo.
  const [resultChange, showResultChange] = useState<ProjectChange | null>(null);
  // An undo that waited for this result's own write was asked for before the result rendered.
  const latestResultChange = useRef<ProjectChange | null>(null);
  const setResultChange = useCallback((change: ProjectChange | null) => {
    latestResultChange.current = change;
    showResultChange(change);
  }, []);
  const newestChange = useProjectChanges(projectId)[0];
  const latest = resultChange !== null && newestChange === resultChange;
  const undoable = latest && resultChange.field !== 'cannot' ? resultChange : null;
  // A clean result is there for its Undo. Once a later change takes that away the photos already show the rest, so the
  // line goes instead of standing over the grid as old news; taking the later change back brings it back.
  const outdated = resultChange !== null && !latest && result !== null && isCleanMarkResult(result);
  const markNoticeSeq = useRef(0);
  // `newest` is the change left on top by the undo: the notice goes once another change is saved.
  const [markNotice, setMarkNotice] = useState<{ id: number; projectId: string; message: string; createdAt: number; newest: ProjectChange | null } | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    setSelection(restoredSelection(projectId, shownDocuments.current));
    setResult(null); setProgress(null); setRemoval(null); setResultChange(null); setMarkNotice(null);
    setInspection({ projectId, open: false, visit: visitRef.current });
    let present = isProjectDetail(projectId);
    const retire = () => {
      if (!present) return;
      present = false;
      visitRef.current += 1;
      if (owner.current?.projectId === projectId) owner.current.active = false;
      setResult(null); setProgress(null); setRemoval(null); setMarkNotice(null);
      setInspection({ projectId, open: false, visit: visitRef.current });
    };
    const unsubscribe = useLibraryStore.subscribe((next, previous) => {
      if (!isLibraryDetail(projectId, next) || !isLibraryDetail(projectId, previous) || !isProjectDetail(projectId)) retire();
      present = isProjectDetail(projectId);
    });
    const unsubscribeEditor = useEditorStore.subscribe((next, previous) => {
      if (!next.hubOpen || !previous.hubOpen) retire();
      present = isProjectDetail(projectId);
    });
    return () => {
      mounted.current = false;
      visitRef.current += 1;
      if (owner.current?.projectId === projectId) owner.current.active = false;
      unsubscribe(); unsubscribeEditor();
    };
  }, [projectId, setResultChange]);

  useLayoutEffect(() => {
    const available = new Set(documents.map(ref => ref.id));
    setSelection(current => {
      if (current.projectId !== projectId || [...current.ids].every(id => available.has(id))) return current;
      const nextIds = new Set([...current.ids].filter(id => available.has(id)));
      const nextRange = new Set([...current.rangeIds].filter(id => available.has(id)));
      const nextAnchor = current.anchorId && available.has(current.anchorId) ? current.anchorId : null;
      return { ...current, ids: nextIds, anchorId: nextAnchor, rangeIds: nextRange };
    });
  }, [projectId, documents]);

  useLayoutEffect(() => {
    if (selection.projectId === projectId) rememberProjectPhotoSelection(projectId, [...selection.ids]);
  }, [projectId, selection]);

  const visit = visitRef.current;
  const ids = selection.projectId === projectId ? selection.ids : new Set<string>();
  const enabled = selection.projectId === projectId && selection.enabled;
  const hasSelection = ids.size > 0;
  const inspecting = inspection.projectId === projectId && inspection.visit === visit && inspection.open;
  const clear = useCallback(() => setSelection(value => ({ ...value, ids: new Set(), anchorId: null, rangeIds: new Set<string>() })), []);
  const toggleMode = useCallback(() => setSelection(value => ({ ...value, enabled: !value.enabled })), []);
  const escapeFocus = useRef<{ origin: Element; target: HTMLElement } | null>(null);

  useEffect(() => {
    if (!hasSelection && !enabled) return;
    return registerProjectDetailEscapeLayer(0, () => {
      if (!isProjectDetail(projectId)) return false;
      const origin = document.activeElement;
      if (origin?.closest('[data-project-selection-bar], [data-project-doc-tile] input[type="checkbox"]')) {
        const target = selectionEscapeFocusTarget(origin);
        if (target) escapeFocus.current = { origin, target };
      }
      if (hasSelection) clear();
      else toggleMode();
      return true;
    });
  }, [clear, enabled, hasSelection, projectId, toggleMode]);

  useEffect(() => {
    if (!inspecting) return;
    return registerProjectDetailEscapeLayer(1, () => {
      if (visit !== visitRef.current || !isProjectDetail(projectId)) return false;
      const trigger = inspectionTriggerRef.current;
      if (trigger && isProjectDetailDisclosureFocused(trigger)) {
        // Closing an empty inspector also removes its disclosure from the selection bar.
        const target = hasSelection ? trigger : selectionEscapeFocusTarget(trigger);
        target?.focus();
      }
      setInspection({ projectId, visit, open: false });
      return true;
    }, () => inspectionTriggerRef.current);
  }, [hasSelection, inspecting, projectId, visit]);

  // Clearing selection can disable a toolbar button, and leaving Select mode removes the tile checkboxes.
  useLayoutEffect(() => {
    const pending = escapeFocus.current;
    escapeFocus.current = null;
    if (!pending) return;
    const { origin, target } = pending;
    const { activeElement, body } = origin.ownerDocument;
    if (activeElement === body || (activeElement === origin && origin.matches(':disabled'))) target.focus();
  }, [selection]);

  const current = (attempt: BatchOwner) => {
    if (!mounted.current || owner.current !== attempt || !attempt.active) return false;
    if (isProjectDetail(attempt.projectId)) return true;
    attempt.active = false;
    return false;
  };
  const claimWork = (quick: boolean) => {
    if (!mounted.current || owner.current || !isProjectDetail(projectId) || !ports.current.claim(quick)) return null;
    const attempt: BatchOwner = { projectId, active: true };
    owner.current = attempt;
    return {
      current: () => current(attempt),
      finish: () => {
        if (owner.current !== attempt) return;
        owner.current = null;
        if (mounted.current) setProgress(null);
        ports.current.release();
      },
    };
  };
  const reserveWork = () => claimWork(false);
  /**
   * The page's one reservation for writes that take the project's turn: ratings, flags and Undo. They share it, because
   * the turns already order them; one reservation each would refuse a press made while another is being saved.
   */
  const reserveTurn = () => {
    let shared = turnWork.current;
    if (!shared?.request.current()) {
      const request = claimWork(true);
      if (!request) return null;
      shared = turnWork.current = { request, users: 0 };
    }
    const own = shared;
    own.users += 1;
    return {
      current: own.request.current,
      finish: () => {
        own.users -= 1;
        if (own.users > 0) return;
        if (turnWork.current === own) turnWork.current = null;
        own.request.finish();
      },
    };
  };
  const stopRemovalRef = useRef(false);
  const setRemovingNow = (value: boolean) => { removingRef.current = value; setRemoving(value); };
  const execute = async (operation: ProjectDocumentBatchOperation, targets: readonly ProjectDocumentTarget[], exportRefs?: readonly LibraryDocumentRef[], exportRun?: ProjectSelectionExport): Promise<boolean> => {
    if (targets.length === 0) return false;
    const request = reserveWork();
    if (!request) return false;
    stopRemovalRef.current = false;
    if (operation.kind === 'remove') setRemovingNow(true);
    setResult(null); setResultChange(null); setMarkNotice(null); setProgress({ projectId, done: 0, total: targets.length });
    try {
      let completed: ProjectDocumentBatchResult;
      if (operation.kind === 'export') {
        if (!exportRefs || !exportRun) return false;
        const exported = await exportRun(exportRefs, request, done => {
          if (request.current()) setProgress({ projectId, done, total: targets.length });
        });
        if (!exported) return false;
        const delivery = exported.delivery;
        const failures = new Map(exported.summary.failed.map(failure => [failure.id, failure]));
        const written = new Set(delivery?.written);
        const skipped = new Map(delivery?.skipped.map(entry => [entry.id, projectExportFailureMessage(entry, delivery?.kind)]));
        completed = {
          projectId, operation,
          ...(delivery ? { exportDelivery: delivery.kind } : {}),
          ...(exported.folderName ? { exportFolderName: exported.folderName } : {}),
          ...(exported.manifestIssue ? { exportManifestIssue: exported.manifestIssue } : {}),
          outcomes: targets.map<ProjectDocumentOutcome>((target, index) => {
            const failure = failures.get(target.id);
            if (failure) {
              const reason = projectExportFailureMessage(failure, delivery?.kind);
              return failure.skippedExisting
                ? { target, status: 'skipped', reason, skippedExisting: true }
                : { target, status: 'unconfirmed', reason };
            }
            if (!delivery) return { target, status: index < exported.processed ? 'download-requested' : 'not-attempted' };
            if (written.has(target.id)) return { target, status: 'written' };
            return { target, status: 'skipped', reason: skipped.get(target.id) };
          }),
        };
      } else if (operation.kind === 'rating' || operation.kind === 'flag') {
        if (!request.current()) return false;
        const mark = operation.kind === 'rating' ? { field: 'rating' as const, value: operation.value } : { field: 'flag' as const, value: operation.value };
        const { result: written, receipt } = await useLibraryStore.getState().setDocumentsMark(projectId, targets.map(target => target.id), mark);
        const changed = new Set(receipt?.changes.map(change => change.id));
        const present = written.status === 'missing' ? new Set<string>() : new Set(written.project.documents.map(ref => ref.id));
        completed = { projectId, operation, outcomes: targets.map<ProjectDocumentOutcome>(target => ({ target,
          status: written.status === 'missing' ? 'missing' : !present.has(target.id) ? 'absent' : changed.has(target.id) ? 'changed' : 'no-op' })) };
        if (receipt && request.current()) setResultChange(receipt);
      } else if (operation.kind === 'clear-product') {
        if (!request.current()) return false;
        const { clearSelectedProductDetails } = await import('@/ui/projects/organization-lazy/ProjectProductListDialog');
        if (!request.current()) return false;
        const { outcomes, receipt } = await clearSelectedProductDetails(projectId, targets);
        completed = { projectId, operation, outcomes };
        if (receipt && request.current()) setResultChange(receipt);
      } else {
        completed = await runProjectDocumentBatch(projectId, targets, operation, {
          current: request.current,
          project: () => useLibraryStore.getState().projects.find(project => project.id === projectId),
          mutate: (id, guard) => useLibraryStore.getState().removeDocumentFromProject(projectId, id, guard),
          mutateBatch: (ids, guards) => useLibraryStore.getState().removeDocumentsFromProject(projectId, ids, { guards, chunkSize: ids.length }),
          stopped: () => stopRemovalRef.current,
          progress: done => { if (request.current()) setProgress({ projectId, done, total: targets.length }); },
        });
        const own = useLibraryStore.getState().projects.find(project => project.id === projectId);
        const removed = own ? newestProjectChange(projectId, own.createdAt) : null;
        if (removed?.cannot === 'removal' && request.current()) setResultChange(removed);
      }
      if (request.current()) {
        const dropped = new Set(completed.outcomes.filter(outcome => outcome.status === 'absent'
          || (operation.kind === 'remove' && outcome.status === 'changed')).map(outcome => outcome.target.id));
        setSelection(selected => selected.projectId === projectId ? { ...selected, ids: new Set([...selected.ids].filter(id => !dropped.has(id))) } : selected);
        setRemoval(null);
        setResult(completed);
        return true;
      }
    } catch (error) {
      if (request.current()) {
        setRemoval(null);
        const reason = operation.kind === 'export'
          ? projectExportFailureMessage(
            error instanceof StorageFullError ? { reason: error.message, storageFull: true }
              : error instanceof BatchExportRefusal ? { reason: error.message, authored: true } : '',
            operation.resume?.destination === 'folder' || operation.resume?.destination === 'zip' ? operation.resume.destination : undefined,
          )
          : projectDocumentFailureMessage(error);
        setResult({ projectId, operation, outcomes: targets.map<ProjectDocumentOutcome>(target => ({ target, status: 'unconfirmed', reason })) });
        return true;
      }
    } finally {
      if (operation.kind === 'remove') setRemovingNow(false);
      request.finish();
    }
    return false;
  };
  const cardUp = useRef(false);
  /**
   * What an Undo or Redo did. On a page without a status row, what the photos show (`shown`) is only read aloud; the rest
   * gets a card, and so does the answer after it, or the card would still tell of the step before.
   */
  const tell = (createdAt: number, message: string, shown: boolean, policy = UNDO_CARD) => {
    const card = shown && !cardUp.current ? null : ports.current.noticeCard?.();
    cardUp.current = Boolean(card) && !shown;
    if (card) { card(message, 'info', undefined, undefined, policy); return; }
    setMarkNotice({ id: ++markNoticeSeq.current, projectId, message, createdAt, newest: newestProjectChange(projectId, createdAt) });
  };
  /**
   * Every Undo of the page: Cmd+Z takes back the newest change, a button the change it was shown for. It waits for
   * writes already on their way, and a button whose change is no longer the newest by then undoes nothing.
   */
  const undoMarks = (asked?: ProjectChange, words?: ProjectUndoWords): Promise<boolean> => {
    const createdAt = useLibraryStore.getState().projects.find(project => project.id === projectId)?.createdAt;
    if (createdAt === undefined) return Promise.resolve(false);
    const say = (message: string, shown = false, policy = UNDO_CARD) => words ? words.answer(message) : tell(createdAt, message, shown, policy);
    if (projectTriageFlagging(projectId)) {
      say(PROJECT_DOCUMENT_SELECTION_COPY.undoWhileFlagging);
      return Promise.resolve(false);
    }
    const arriving = photosArriving(projectId);
    if (arriving) {
      const show = ports.current.notify;
      if (show) void import('./stillAddingPhotos').then(({ tellStillAdding }) => tellStillAdding(arriving, show), () => say(PROJECT_DOCUMENT_SELECTION_COPY.stillAdding));
      else say(PROJECT_DOCUMENT_SELECTION_COPY.stillAdding);
      return Promise.resolve(false);
    }
    if (catalogueKeepAllProgress(projectId) || projectStepRunning(projectId)) {
      say(PROJECT_DOCUMENT_SELECTION_COPY.undoWhileKeeping);
      return Promise.resolve(false);
    }
    // Notes typed a moment ago wait to be saved; they are the newest change.
    flushProjectNotesDraft(projectId);
    const pressed = visitRef.current;
    const held = reserveTurn();
    return inProjectTurn(projectId, async () => {
      // Other work of this page held the reservation; it lets go just after its turn ends.
      if (!held) await new Promise(resolve => setTimeout(resolve));
      const request = held ?? (pressed === visitRef.current ? reserveTurn() : null);
      if (!request) return false;
      try {
        if (!request.current() || (asked && projectChangeUndone(asked))) return false;
        const change = newestProjectChange(projectId, createdAt);
        if (asked && change !== asked) { say(PROJECT_DOCUMENT_SELECTION_COPY.undoNewerFirst); return false; }
        if (!change) {
          say(ports.current.undoElsewhere?.() ?? (takeUndoLimitNotice(projectId, createdAt) ? PROJECT_DOCUMENT_SELECTION_COPY.undoLimit : PROJECT_DOCUMENT_SELECTION_COPY.nothingToUndo));
          return false;
        }
        const families = change.field === 'productFamily' ? ports.current.families?.current : null;
        if (families) { await families.undo(change); return true; }
        try {
          const before = newestTakenBackChange(projectId, createdAt);
          const message = await undoProjectGridChange(change, false, words?.only);
          if (!request.current()) return false;
          // A step that stays the newest keeps its line: photos were removed and nothing before that can be undone.
          if (change === latestResultChange.current && newestProjectChange(projectId, createdAt) !== change) setResult(null);
          const back = newestTakenBackChange(projectId, createdAt);
          say(message, back !== null && back !== before && back.changes.length === change.changes.length && change.field !== 'notes' && change.field !== 'colorTag', undoCard(change));
          return true;
        } catch (error) {
          if (request.current()) say(projectDocumentFailureMessage(error));
          return false;
        }
      } finally {
        request.finish();
      }
    });
  };
  /** Shift+Cmd+Z: makes the last taken-back change again, under the same turn and reservation as Undo. */
  const redoMarks = (words?: ProjectUndoWords): Promise<boolean> => {
    const createdAt = useLibraryStore.getState().projects.find(project => project.id === projectId)?.createdAt;
    if (createdAt === undefined || projectTriageFlagging(projectId) || catalogueKeepAllProgress(projectId) || projectStepRunning(projectId) || photosArriving(projectId)) return Promise.resolve(false);
    const pressed = visitRef.current;
    const held = reserveTurn();
    return inProjectTurn(projectId, async () => {
      if (!held) await new Promise(resolve => setTimeout(resolve));
      const request = held ?? (pressed === visitRef.current ? reserveTurn() : null);
      if (!request) return false;
      const newest = newestProjectChange(projectId, createdAt);
      const say = (message: string) => { if (words) words.answer(message); else if (request.current()) tell(createdAt, message, newestProjectChange(projectId, createdAt) !== newest); };
      try {
        const change = request.current() ? newestTakenBackChange(projectId, createdAt) : null;
        if (!change) return false;
        say(await redoProjectGridChange(change));
        return true;
      } catch (error) {
        say(projectDocumentFailureMessage(error));
        return false;
      } finally {
        request.finish();
      }
    });
  };
  const isCurrentView = () => mounted.current && visit === visitRef.current && isProjectDetail(projectId)
    && useLibraryStore.getState().projects.some(project => project.id === projectId);
  /** Where focus goes when the control that had it is gone: a selected photo, else the photo Tab would reach. */
  const focusPhotos = () => {
    if (!isCurrentView()) return;
    const pane = document.querySelector('[data-project-detail]');
    // Of a photo drawn twice, the copy the person selected.
    const spot = [...ids].map(id => lastProjectTileSpot(pane, id)).find(found => found !== null);
    const own = pane && spot ? projectTileTarget(pane, spot.id, spot.region) : null;
    if (own) { own.focus(); return; }
    const selected = [...pane?.querySelectorAll<HTMLElement>('[data-project-photo-target]') ?? []]
      .filter(target => ids.has(target.dataset.projectPhotoTarget ?? ''));
    (selected.find(target => target.tabIndex === 0) ?? selected[0] ?? gridFocusTarget(pane))?.focus();
  };
  const capture = (ordered: readonly LibraryDocumentRef[]) => ordered.filter(ref => ids.has(ref.id));
  const requestRemoval = (targets: ProjectDocumentTarget[]) => {
    if (targets.length === 0 || owner.current || ports.current.busy() || !isProjectDetail(projectId)) return false;
    setRemoval({ projectId, targets });
    return true;
  };
  const run = (operation: ProjectDocumentBatchOperation, refs: readonly LibraryDocumentRef[], exportRun?: ProjectSelectionExport) => {
    const targets = captureProjectDocumentTargets(refs);
    if (targets.length === 0) return;
    if (operation.kind === 'remove') {
      requestRemoval(targets);
    } else if (operation.kind === 'export') void execute(operation, targets, refs, exportRun);
    else void execute(operation, targets);
  };
  const retry = (reviewExport?: (refs: readonly LibraryDocumentRef[]) => void) => {
    if (!result || result.projectId !== projectId || owner.current) return;
    const retryable = result.outcomes.filter(outcome => isRetryableProjectDocumentOutcome(result.operation, outcome));
    const available = useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents ?? [];
    const byId = new Map(available.map(ref => [ref.id, ref]));
    const refs = retryable.flatMap(outcome => {
      const ref = byId.get(outcome.target.id);
      return ref && (result.operation.kind !== 'export' || ref.source.kind !== 'placeholder') ? [ref] : [];
    });
    if (result.operation.kind === 'remove' && result.outcomes.some(outcome => outcome.target.removalGuard)) return;
    if (result.operation.kind === 'export') reviewExport?.(refs);
    else run(result.operation, refs);
  };
  const activeMarkNotice = markNotice?.projectId === projectId && newestProjectChange(projectId, markNotice.createdAt) === markNotice.newest
    ? markNotice : null;
  return {
    inspectionId, inspectionTriggerRef, inspecting,
    toggleInspection: () => {
      if (mounted.current && visit === visitRef.current && isProjectDetail(projectId)) {
        setInspection(value => visit === visitRef.current ? { projectId, visit, open: !value.open } : value);
      }
    },
    exclude: (id: string) => {
      if (!mounted.current || visit !== visitRef.current || !isProjectDetail(projectId)
        || owner.current || ports.current.busy() || !ids.has(id)) return false;
      setSelection(value => {
        if (visit !== visitRef.current || value.projectId !== projectId || !value.ids.has(id)) return value;
        const next = new Set(value.ids); next.delete(id);
        const nextRange = new Set(value.rangeIds); nextRange.delete(id);
        return { ...value, ids: next, rangeIds: nextRange, anchorId: value.anchorId === id ? null : value.anchorId };
      });
      return true;
    },
    selectOnly: (id: string) => setSelection(value => ({
      ...value,
      ids: new Set([id]),
      anchorId: id,
      rangeIds: new Set([id]),
    })),
    /** `origin` is the photo a keyboard range starts on: with no anchor yet, it is the range's first photo. */
    selectRange: (id: string, shown: readonly LibraryDocumentRef[], additive = false, origin?: string) =>
      setSelection(value => {
        const targetIndex = shown.findIndex(ref => ref.id === id);
        if (targetIndex < 0) return value;
        let anchorIndex = value.anchorId ? shown.findIndex(ref => ref.id === value.anchorId) : -1;
        if (anchorIndex < 0 && origin !== undefined) anchorIndex = shown.findIndex(ref => ref.id === origin);
        if (anchorIndex < 0) {
          anchorIndex = shown.findIndex(ref => value.ids.has(ref.id));
        }
        if (anchorIndex < 0) {
          return {
            ...value,
            ids: additive ? new Set([...value.ids, id]) : new Set([id]),
            anchorId: id,
            rangeIds: new Set([id]),
          };
        }
        const start = Math.min(anchorIndex, targetIndex);
        const end = Math.max(anchorIndex, targetIndex);
        const nextRange = new Set(shown.slice(start, end + 1).map(ref => ref.id));
        const anchorId = shown[anchorIndex]!.id;
        if (
          !additive
          && value.rangeIds.size === value.ids.size
          && [...value.ids].every(member => value.rangeIds.has(member))
        ) {
          return { ...value, ids: nextRange, anchorId, rangeIds: nextRange };
        }
        const next = new Set(value.ids);
        for (const previous of value.rangeIds) next.delete(previous);
        for (const member of nextRange) next.add(member);
        return { ...value, ids: next, anchorId, rangeIds: nextRange };
      }),
    ids, enabled, toggleMode,
    toggle: (id: string) => setSelection(value => {
      const next = new Set(value.ids);
      const adding = !next.has(id);
      if (adding) next.add(id); else next.delete(id);
      return {
        ...value,
        ids: next,
        anchorId: id,
        rangeIds: adding ? new Set([id]) : new Set<string>(),
      };
    }),
    /** The whole selection at once, as a dragged box sets it; leaves Select mode as it is. */
    replace: (next: ReadonlySet<string>, anchorId: string | null) => setSelection(value => ({
      ...value, ids: new Set(next), anchorId, rangeIds: new Set<string>(),
    })),
    selectShown: (shown: readonly LibraryDocumentRef[]) => setSelection(value => {
      if (shown.length === 0) return value;
      return {
        ...value,
        ids: new Set([...value.ids, ...shown.map(ref => ref.id)]),
        anchorId: value.anchorId ?? shown[0]?.id ?? null,
        rangeIds: new Set<string>(),
      };
    }),
    selectIds: (targetIds: readonly string[]) => setSelection(value => {
      const available = new Set(shownDocuments.current.map(ref => ref.id));
      const next = new Set<string>();
      for (const id of targetIds) if (available.has(id)) next.add(id);
      const last = [...next].at(-1) ?? null;
      return {
        ...value,
        enabled: next.size > 0 ? true : value.enabled,
        ids: next,
        anchorId: last,
        rangeIds: new Set<string>(),
      };
    }),
    /** One product group's Select All / Deselect All: adds or removes only `group`, never the rest of the selection. */
    setGroupSelected: (group: readonly LibraryDocumentRef[], selected: boolean) => setSelection(value => {
      if (group.length === 0) return value;
      const next = new Set(value.ids);
      for (const ref of group) {
        if (selected) next.add(ref.id);
        else next.delete(ref.id);
      }
      return {
        ...value,
        enabled: selected ? true : value.enabled,
        ids: next,
        anchorId: next.has(value.anchorId ?? '') ? value.anchorId : null,
        rangeIds: new Set<string>(),
      };
    }),
    invertShown: (shown: readonly LibraryDocumentRef[]) => setSelection(value => {
      if (shown.length === 0) return value;
      const next = new Set(value.ids);
      for (const ref of shown) {
        if (next.has(ref.id)) next.delete(ref.id);
        else next.add(ref.id);
      }
      return {
        ...value,
        ids: next,
        anchorId: null,
        rangeIds: new Set<string>(),
      };
    }),
    selectSample: (shown: readonly LibraryDocumentRef[], count?: number) => setSelection(value => {
      const picked = sampleProjectPhotoIds(shown, count);
      if (picked.length === 0) return value;
      return {
        ...value,
        enabled: true,
        ids: new Set(picked),
        anchorId: picked.at(-1) ?? null,
        rangeIds: new Set<string>(),
      };
    }),
    clear,
    capture, run, retry, requestRemoval,
    reserveWork,
    reserveTurn,
    /** Whether the page is busy only with ratings, flags or an Undo, which more presses may join. */
    savingMarks: () => turnWork.current !== null,
    isCurrentView, focusPhotos,
    confirmRemoval: () => removal?.projectId === projectId ? execute({ kind: 'remove' }, removal.targets) : Promise.resolve(false),
    stopRemoval: () => { stopRemovalRef.current = true; },
    closeRemoval: () => { if (!removingRef.current) setRemoval(null); },
    dismiss: () => { if (!owner.current) { setResult(null); setMarkNotice(null); } },
    /** The shown result's change while it can be undone. */
    undoable,
    undoMarks, redoMarks,
    markNotice: activeMarkNotice?.message ?? null,
    markNoticeId: activeMarkNotice?.id ?? 0,
    /** Clears the current notice (or only the notice matching `id`, so an expired timer never wipes a newer one). */
    clearMarkNotice: (id?: number) => setMarkNotice(current => (id === undefined || current?.id === id) ? null : current),
    removal: removal?.projectId === projectId ? removal : null,
    removing,
    result: result?.projectId === projectId && !outdated ? result : null,
    progress: progress?.projectId === projectId ? progress : null,
  };
}
