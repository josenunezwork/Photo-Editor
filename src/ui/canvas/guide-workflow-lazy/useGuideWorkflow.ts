import { useLayoutEffect, useRef, useState } from 'react';

import type { GuideOrientation } from '@/model/Guide';
import { guideAxisLength } from '@/lib/shell/guides';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { GuideWorkspaceProps } from '@/ui/canvas/overlay/guideWorkflowTypes';

import { GUIDE_WORKFLOW_COPY as COPY } from './guideWorkflowCopy';
import {
  exactGuideHistory, exactGuideSuccessor, GUIDE_PAGE_SIZE, guidePage, parseGuideCoordinate, renewGuideSource, selectGuide, selectionMatches,
  validGuideInventory, type GuideAction, type GuideFilter, type GuideRow, type GuideSelection,
} from './guideWorkflowModel';

interface Draft {
  readonly visit: GuideWorkspaceProps['visit'];
  readonly selected: GuideSelection | null;
  readonly coordinate: string;
  readonly filter: GuideFilter;
  readonly page: number;
  readonly deleteReview: boolean;
  readonly outcome: string;
}

/** A visit opened from a guide on the canvas starts on that guide; one it cannot read starts on the list. */
function openingDraft(visit: GuideWorkspaceProps['visit']): Draft {
  const document = visit.document.deref();
  const index = visit.guideId !== undefined && document && validGuideInventory(document)
    ? document.guides.findIndex((guide) => guide.id === visit.guideId) : -1;
  const selected = index >= 0 ? selectGuide(document, { ...document!.guides[index]!, ordinal: index + 1 }) : null;
  return { visit, selected, coordinate: selected?.position.toString() ?? '', filter: 'all', page: selected ? Math.floor(index / GUIDE_PAGE_SIZE) : 0, deleteReview: false, outcome: '' };
}

/** Each explicit action rechecks the visit, and only exact native publication renews its source. */
export function useGuideWorkflow(props: GuideWorkspaceProps) {
  const { visit, available, retire, close } = props;
  const [draft, setDraft] = useState<Draft>(() => openingDraft(visit));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useLayoutEffect(() => {
    setDraft((previous) => previous.visit === visit ? previous : { ...previous, visit, selected: null, coordinate: '', page: 0, deleteReview: false, outcome: '' });
  }, [visit]);
  const inventory = guidePage(visit.document.deref(), draft.filter, draft.page);
  const editable = draft.visit === visit && !visit.retired && !visit.busy && inventory.valid;
  const feedback = (outcome: string) => setDraft((previous) => ({ ...previous, outcome }));
  const selectedSource = () => {
    const selected = draftRef.current.selected;
    const state = useEditorStore.getState();
    return draftRef.current.visit === visit && selected && available(visit) && state.document
      && validGuideInventory(state.document) && selectionMatches(selected, state.document) ? { selected, state } : null;
  };
  const choose = (row: GuideRow) => {
    if (!editable || !available(visit)) return;
    const selected = selectGuide(visit.document.deref(), row);
    if (!selected) { retire(); return; }
    setDraft((previous) => ({ ...previous, selected, coordinate: selected.position.toString(), deleteReview: false, outcome: '' }));
  };

  const dispatch = (action: GuideAction) => {
    const source = action.kind === 'add'
      ? (editable && available(visit) && useEditorStore.getState().document ? { selected: null, state: useEditorStore.getState() } : null)
      : selectedSource();
    if (!source || visit.busy) { retire(); feedback(COPY.refused); return; }
    const { selected, state: before } = source;
    const beforeDocument = before.document!;
    if (action.kind === 'move' && selected && Math.abs(selected.position - action.position) < 1e-6) {
      setDraft((previous) => ({ ...previous, coordinate: selected.position.toString(), deleteReview: false, outcome: COPY.unchanged }));
      return;
    }
    const publication: {
      document: typeof beforeDocument | null;
      history: typeof before.history | null;
      command: ReturnType<typeof commandPublishedForDocument>;
    } = { document: null, history: null, command: null };
    let interrupted = false;
    visit.busy = true;
    visit.publication = (next, previous) => {
      const live = useEditorStore.getState();
      if (live.document !== next.document || live.history !== next.history || next.showGuides !== before.showGuides
        || previous.showGuides !== before.showGuides) { interrupted = true; return false; }
      if (!publication.document) {
        if (next.document === beforeDocument && next.history === before.history && previous.document === beforeDocument && previous.history === before.history) return true;
        if (previous.document !== beforeDocument || previous.history !== before.history || next.history !== before.history || !next.document
          || !exactGuideSuccessor(beforeDocument, next.document, selected, action)) { interrupted = true; return false; }
        publication.document = next.document;
        return true;
      }
      if (next.document !== publication.document || previous.document !== publication.document) { interrupted = true; return false; }
      if (!publication.history) {
        if (previous.history === before.history && next.history === before.history) return true;
        const candidate = next.history.undoStack[next.history.undoStack.length - 1];
        if (previous.history !== before.history || !candidate
          || candidate.label !== (action.kind === 'add' ? 'Add ' + action.orientation + ' guide' : action.kind === 'move' ? 'Move guide' : 'Delete guide')
          || !exactGuideHistory(before.history, next.history, candidate)) { interrupted = true; return false; }
        publication.command = candidate;
        publication.history = next.history;
        return true;
      }
      if (previous.history !== publication.history || next.history !== publication.history) { interrupted = true; return false; }
      return true;
    };
    try {
      if (action.kind === 'add') before.addGuide(action.orientation, action.position);
      else if (action.kind === 'move' && selected) before.moveGuide(selected.id, action.position);
      else if (selected) before.deleteGuide(selected.id);
    } catch {
      // A native notification can throw after publication; the final witness still decides the outcome.
    } finally {
      visit.publication = null;
      visit.busy = false;
    }
    const current = useEditorStore.getState();
    if (!interrupted && !visit.retired && publication.document && publication.history && publication.command
      && current.document === publication.document && current.history === publication.history
      && current.documentReplacementEpoch === visit.epoch && commandPublishedForDocument(publication.document) === publication.command) {
      renewGuideSource(visit, current);
      if (!available(visit)) { feedback(COPY.unconfirmed); return; }
      const added = action.kind === 'add' ? current.document?.guides.at(-1) : null;
      const nextSelected = added ? selectGuide(current.document ?? undefined, { ...added, ordinal: current.document!.guides.length })
        : action.kind === 'move' && selected ? selectGuide(current.document ?? undefined, { ...selected, position: action.position }) : null;
      setDraft((previous) => ({ ...previous, selected: nextSelected, coordinate: nextSelected?.position.toString() ?? '', deleteReview: false,
        filter: action.kind === 'add' ? 'all' : previous.filter,
        page: action.kind === 'add' ? Math.floor((current.document!.guides.length - 1) / GUIDE_PAGE_SIZE) : previous.page,
        outcome: action.kind === 'add' ? COPY.added : action.kind === 'move' ? COPY.applied : COPY.deleted }));
    } else {
      retire();
      feedback(current.document === beforeDocument && current.history === before.history && !interrupted ? COPY.refused : COPY.unconfirmed);
    }
  };
  const move = () => {
    const selected = draftRef.current.selected;
    if (!selected || draftRef.current.deleteReview) return;
    const coordinate = parseGuideCoordinate(draftRef.current.coordinate, selected, visit);
    if (coordinate === null) { feedback(COPY.invalidCoordinate); return; }
    dispatch({ kind: 'move', position: coordinate });
  };
  const prepareDelete = () => {
    if (!selectedSource() || visit.busy) { retire(); return; }
    setDraft((previous) => ({ ...previous, deleteReview: true, outcome: '' }));
  };
  const confirmDelete = () => { if (draftRef.current.deleteReview) dispatch({ kind: 'delete' }); };

  const show = () => {
    if (!editable || !available(visit)) return;
    const before = useEditorStore.getState();
    if (before.showGuides) return;
    let interrupted = false;
    let shown = false;
    visit.busy = true;
    visit.publication = (next, previous) => {
      const current = useEditorStore.getState();
      if (next.document !== before.document || previous.document !== before.document || next.history !== before.history || previous.history !== before.history
        || current.document !== next.document || current.history !== next.history || current.showGuides !== next.showGuides
        || (shown && !next.showGuides) || (previous.showGuides && !next.showGuides)) { interrupted = true; return false; }
      shown ||= next.showGuides;
      return true;
    };
    try { before.toggleGuides(); } catch { /* Confirm the published visibility even if notification throws. */ }
    finally { visit.busy = false; visit.publication = null; }
    const current = useEditorStore.getState();
    if (!interrupted && !visit.retired && shown && current.showGuides && current.document === before.document && current.history === before.history) {
      renewGuideSource(visit, current);
      if (available(visit)) { feedback(COPY.shown); return; }
    }
    retire(); feedback(COPY.unconfirmed);
  };

  const locate = () => {
    const source = selectedSource();
    if (!source || visit.busy || draftRef.current.deleteReview) { retire(); return; }
    const { selected, state: before } = source;
    if (!before.showGuides) { feedback(COPY.hidden); return; }
    const { width, height } = before.canvasSize;
    const zoom = before.viewport.zoom;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 32 || height < 32 || !Number.isFinite(zoom) || zoom <= 0) {
      feedback(COPY.locateFailed); return;
    }
    const panX = width / 2 - (selected.orientation === 'vertical' ? selected.position : visit.width / 2) * zoom;
    const panY = height / 2 - (selected.orientation === 'horizontal' ? selected.position : visit.height / 2) * zoom;
    if (!Number.isFinite(panX) || !Number.isFinite(panY)) { feedback(COPY.locateFailed); return; }
    let interrupted = false;
    let navigated = false;
    const sameViewport = (state: typeof before) => state.viewport.zoom === zoom && state.viewport.panX === panX && state.viewport.panY === panY;
    visit.busy = true;
    visit.publication = (next, previous) => {
      const live = useEditorStore.getState();
      if (next.document !== before.document || previous.document !== before.document || next.history !== before.history || previous.history !== before.history
        || live.document !== next.document || live.history !== next.history || !next.showGuides || !previous.showGuides
        || next.canvasSize !== before.canvasSize || previous.canvasSize !== before.canvasSize || live.viewport !== next.viewport
        || (navigated && !sameViewport(next)) || (!navigated && previous.viewport !== before.viewport)) { interrupted = true; return false; }
      if (next.viewport !== before.viewport) {
        if (!sameViewport(next)) { interrupted = true; return false; }
        navigated = true;
      }
      return true;
    };
    let threw = false;
    try { before.setViewport({ panX, panY }); } catch { threw = true; /* Native viewport publication, rather than return, proves navigation. */ }
    finally { visit.busy = false; visit.publication = null; }
    const current = useEditorStore.getState();
    // A view already on the guide keeps its viewport object, so no publication
    // proves the move; an accepted (non-throwing) write that left it in place does.
    const arrived = navigated || (!threw && current.viewport === before.viewport && sameViewport(before));
    if (!interrupted && !visit.retired && arrived && sameViewport(current) && current.canvasSize === before.canvasSize && available(visit)) {
      close({ guide: { id: selected.id, orientation: selected.orientation, position: selected.position }, zoom, panX, panY, canvasWidth: width, canvasHeight: height });
    } else { retire(); feedback(COPY.locateFailed); }
  };

  return {
    draft, inventory, editable, choose, move,
    add: (orientation: GuideOrientation) => {
      const position = guideAxisLength(orientation, visit) / 2;
      const guides = visit.document.deref()?.guides ?? [];
      const index = guides.findIndex((guide) => guide.orientation === orientation && Math.abs(guide.position - position) < 1e-6);
      if (index >= 0) {
        choose({ ...guides[index]!, ordinal: index + 1 });
        setDraft((previous) => ({ ...previous, filter: 'all', page: Math.floor(index / GUIDE_PAGE_SIZE) }));
      } else dispatch({ kind: 'add', orientation, position });
    },
    prepareDelete, confirmDelete, show, locate,
    coordinateValid: Boolean(draft.selected && parseGuideCoordinate(draft.coordinate, draft.selected, visit) !== null),
    maxPosition: draft.selected ? guideAxisLength(draft.selected.orientation, visit) : 0,
    setCoordinate: (coordinate: string) => setDraft((previous) => ({ ...previous, coordinate, deleteReview: false, outcome: '' })),
    resetCoordinate: () => setDraft((previous) => ({ ...previous, coordinate: previous.selected?.position.toString() ?? '', outcome: '' })),
    setFilter: (filter: GuideFilter) => setDraft((previous) => ({ ...previous, filter, page: 0 })),
    setPage: (page: number) => setDraft((previous) => ({ ...previous, page })),
    cancelDelete: () => setDraft((previous) => ({ ...previous, deleteReview: false })),
  };
}
