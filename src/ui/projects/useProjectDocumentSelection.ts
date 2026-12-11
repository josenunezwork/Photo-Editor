import { rememberProjectPhotoSelection, subscribeProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProductListSaveReceipt } from '@/lib/library/organization-lazy/productListMatch';
import type { ReviewMarkReceipt } from '@/lib/library/projectReviewMarks';
import type { ControlledProjectExportResult } from '@/lib/library/batchExport';
import type { ProjectExportReservation } from './useProjectBatchExportWorkflow';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { documentTabHasUnsavedWork } from './projectCollectionSaveState';
import { getProjectDocumentLink } from './projectDocumentLinkState';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { isProjectDetailDisclosureFocused, registerProjectDetailEscapeLayer } from './projectDetailEscape';
import { captureProjectDocumentTargets, isRetryableProjectDocumentOutcome, projectDocumentFailureMessage, runProjectDocumentBatch, type ProjectDocumentBatchOperation,
  type ProjectDocumentBatchResult, type ProjectDocumentOutcome, type ProjectDocumentTarget } from './projectDocumentBatch';

export type ProjectSelectionExport = (refs: readonly LibraryDocumentRef[], reservation: ProjectExportReservation,
  progress: (done: number) => void) => Promise<ControlledProjectExportResult | null>;

interface BatchOwner { projectId: string; active: boolean; }
interface SelectionWorkPorts { claim: () => boolean; release: () => void; busy: () => boolean; }
type SelectionUndoState =
  | { readonly kind: 'mark'; readonly projectId: string; readonly receipt: ReviewMarkReceipt }
  | { readonly kind: 'product'; readonly projectId: string; readonly receipt: ProductListSaveReceipt };

function isLibraryDetail(projectId: string, library: ReturnType<typeof useLibraryStore.getState>): boolean {
  return library.hubSection === 'projects'
    && library.hubProjectId === projectId && library.cullRequest === null && library.projectAutomationProjectId === null && library.projects.some(project => project.id === projectId);
}
function isProjectDetail(projectId: string): boolean {
  return useEditorStore.getState().hubOpen && isLibraryDetail(projectId, useLibraryStore.getState());
}

function selectionEscapeFocusTarget(origin: Element): HTMLElement | null {
  const pane = origin.closest('[data-project-detail]');
  const tile = origin.closest('[data-project-doc-tile]');
  return tile?.querySelector<HTMLElement>('[data-project-photo-target]')
    ?? pane?.querySelector<HTMLElement>('[data-project-photo-target][tabindex="0"]')
    ?? pane?.querySelector<HTMLElement>('[data-project-detail-back]')
    ?? null;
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
    setSelection({ projectId, enabled: true, ids: new Set(selected), anchorId: selected.at(-1) ?? null,
      rangeIds: new Set<string>() });
  }), [projectId, documents]);
  const [result, setResult] = useState<ProjectDocumentBatchResult | null>(null);
  const [progress, setProgress] = useState<{ projectId: string; done: number; total: number } | null>(null);
  const [removal, setRemoval] = useState<{ projectId: string; targets: ProjectDocumentTarget[] } | null>(null);
  // The last selection-wide rating, flag, or product-details clear, undone as one step from the results or with Undo in the grid.
  const [markUndo, setMarkUndo] = useState<SelectionUndoState | null>(null);
  const [markNotice, setMarkNotice] = useState<{ projectId: string; message: string } | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    setSelection(restoredSelection(projectId, shownDocuments.current));
    setResult(null); setProgress(null); setRemoval(null); setMarkUndo(null); setMarkNotice(null);
    setInspection({ projectId, open: false, visit: visitRef.current });
    let present = isProjectDetail(projectId);
    const retire = () => {
      if (!present) return;
      present = false;
      visitRef.current += 1;
      if (owner.current?.projectId === projectId) owner.current.active = false;
      setResult(null); setProgress(null); setRemoval(null);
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
  }, [projectId]);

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
  const reserveWork = () => {
    if (!mounted.current || owner.current || !isProjectDetail(projectId) || !ports.current.claim()) return null;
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
  const execute = async (operation: ProjectDocumentBatchOperation, targets: readonly ProjectDocumentTarget[], exportRefs?: readonly LibraryDocumentRef[], exportRun?: ProjectSelectionExport): Promise<boolean> => {
    if (targets.length === 0) return false;
    const request = reserveWork();
    if (!request) return false;
    setResult(null); setMarkNotice(null); setProgress({ projectId, done: 0, total: targets.length });
    try {
      let completed: ProjectDocumentBatchResult;
      if (operation.kind === 'export') {
        if (!exportRefs || !exportRun) return false;
        const exported = await exportRun(exportRefs, request, done => {
          if (request.current()) setProgress({ projectId, done, total: targets.length });
        });
        if (!exported) return false;
        const failures = new Map(exported.summary.failed.map(failure => [failure.id, projectDocumentFailureMessage(failure.reason)]));
        const delivery = exported.delivery;
        const written = new Set(delivery?.written);
        const skipped = new Map(delivery?.skipped.map(entry => [entry.id, projectDocumentFailureMessage(entry.reason)]));
        completed = {
          projectId, operation,
          ...(delivery ? { exportDelivery: delivery.kind } : {}),
          ...(exported.manifestIssue ? { exportManifestIssue: exported.manifestIssue } : {}),
          outcomes: targets.map<ProjectDocumentOutcome>((target, index) => {
            const failure = failures.get(target.id);
            if (failure) return { target, status: 'unconfirmed', reason: failure };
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
        if (receipt && request.current()) setMarkUndo({ kind: 'mark', projectId, receipt });
      } else if (operation.kind === 'clear-product') {
        if (!request.current()) return false;
        const { clearSelectedProductDetails } = await import('@/ui/projects/organization-lazy/ProjectProductListDialog');
        if (!request.current()) return false;
        const { outcomes, receipt } = await clearSelectedProductDetails(projectId, targets);
        completed = { projectId, operation, outcomes };
        if (receipt && request.current()) setMarkUndo({ kind: 'product', projectId, receipt });
      } else {
        completed = await runProjectDocumentBatch(projectId, targets, operation, {
          current: request.current,
          project: () => useLibraryStore.getState().projects.find(project => project.id === projectId),
          mutate: (id, guard) => useLibraryStore.getState().removeDocumentFromProject(projectId, id, guard),
          progress: done => { if (request.current()) setProgress({ projectId, done, total: targets.length }); },
        });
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
        setResult({ projectId, operation, outcomes: targets.map<ProjectDocumentOutcome>(target => ({ target, status: 'unconfirmed',
          reason: projectDocumentFailureMessage(error) })) });
        return true;
      }
    } finally {
      request.finish();
    }
    return false;
  };
  const undoMarks = async (): Promise<boolean> => {
    const pending = markUndo;
    if (!pending || pending.projectId !== projectId) return false;
    const request = reserveWork();
    if (!request) return false;
    try {
      if (pending.kind === 'mark') {
        const restored = await useLibraryStore.getState().undoDocumentsMark(pending.receipt);
        if (!request.current()) return false;
        setMarkUndo(current => current === pending ? null : current);
        setResult(current => current?.projectId === projectId && (current.operation.kind === 'rating' || current.operation.kind === 'flag') ? null : current);
        setMarkNotice({ projectId, message: restored.status === 'changed' ? COPY.marksUndone : COPY.marksNothingToUndo });
        return true;
      }
      const { undoSelectedProductDetails } = await import('@/ui/projects/organization-lazy/ProjectProductListDialog');
      if (!request.current()) return false;
      const changed = await undoSelectedProductDetails(pending.receipt);
      if (!request.current()) return false;
      setMarkUndo(current => current === pending ? null : current);
      setResult(current => current?.projectId === projectId && current.operation.kind === 'clear-product' ? null : current);
      setMarkNotice({ projectId, message: changed ? COPY.productDetailsUndone : COPY.productDetailsNothingToUndo });
      return true;
    } catch (error) {
      if (request.current()) setMarkNotice({ projectId, message: projectDocumentFailureMessage(error) });
      return false;
    } finally {
      request.finish();
    }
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
    selectRange: (id: string, shown: readonly LibraryDocumentRef[], additive = false) =>
      setSelection(value => {
        const targetIndex = shown.findIndex(ref => ref.id === id);
        if (targetIndex < 0) return value;
        let anchorIndex = value.anchorId ? shown.findIndex(ref => ref.id === value.anchorId) : -1;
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
    selectShown: (shown: readonly LibraryDocumentRef[]) => setSelection(value => {
      if (shown.length === 0) return value;
      return {
        ...value,
        ids: new Set([...value.ids, ...shown.map(ref => ref.id)]),
        anchorId: value.anchorId ?? shown[0]?.id ?? null,
        rangeIds: new Set<string>(),
      };
    }),
    clear,
    capture, run, retry, requestRemoval,
    reserveWork,
    isCurrentView: () => mounted.current && visit === visitRef.current && isProjectDetail(projectId)
      && useLibraryStore.getState().projects.some(project => project.id === projectId),
    confirmRemoval: () => removal?.projectId === projectId ? execute({ kind: 'remove' }, removal.targets) : Promise.resolve(false),
    closeRemoval: () => { if (!owner.current) setRemoval(null); },
    dismiss: () => { if (!owner.current) { setResult(null); setMarkNotice(null); } },
    markReceipt: markUndo?.projectId === projectId ? markUndo.receipt : null,
    undoMarks,
    markNotice: markNotice?.projectId === projectId ? markNotice.message : null,
    removal: removal?.projectId === projectId ? removal : null,
    result: result?.projectId === projectId ? result : null,
    progress: progress?.projectId === projectId ? progress : null,
  };
}
