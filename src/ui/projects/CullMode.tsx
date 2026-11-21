import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { ChevronLeft, ChevronRight, Columns2, Flag, ImageIcon, Lock, Pin, Star, X } from 'lucide-react';

import { cullActionAdvances, cullKeyAction, type CullAction } from '@/lib/shell/cullKeys';
import { isTextEntryTarget } from '@/lib/shell/keymap';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore, type CullRequest } from '@/state/libraryStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { documentFlag, documentRating, orderCullDocuments } from './browserModel';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { useCullPreviewCache, useCullPreviewPrefetch, useCullPreviewWorkflow } from './useCullPreviewWorkflow';
import { CullPreviewPane } from './CullPreviewPane';
import { LibraryThumbnailImage } from './LibraryThumbnailImage';
import { useCullPaneZoom } from './useCullPaneZoom';
import { useCullArrivalHighlight } from './useCullArrivalHighlight';
import {
  CULL_COMPLETE_BODY,
  CULL_COMPLETE_HEADING,
  CULL_COMPACT_KEY_LEGEND,
  CULL_COMPARE,
  CULL_COMPARE_CHALLENGER,
  CULL_COMPARE_HINT,
  CULL_COMPARE_KEY_LEGEND,
  CULL_COMPARE_NEXT,
  CULL_COMPARE_PIN,
  CULL_COMPARE_PREVIOUS,
  CULL_COMPARE_REFERENCE,
  CULL_KEY_LEGEND,
  CULL_LOCK_ZOOM,
  CULL_LOCK_ZOOM_HINT,
  CULL_REENTER_LABEL,
  cullCompleteStatus,
  cullCurrentPhotoStatus,
  cullFocusPhoto,
  cullPhotoIdentity,
} from './cullModeCopy';
import {
  CULL_PERSISTENCE_CLOSE_NOW_EXPLANATION,
  CULL_PERSISTENCE_CLOSE_NOW_LABEL,
  CULL_PERSISTENCE_CONTINUE_LABEL,
  cullPersistenceCloseNowLabel,
  cullPersistenceClosingAfterSave,
  cullPersistenceContinueLabel,
  cullPersistenceFailure,
  cullPersistenceRetryLabel,
  cullPersistenceSaving,
} from './cullPersistenceCopy';

/** Stable empty ref list so an absent project never churns the preview effect. */
const EMPTY_DOCUMENTS: readonly LibraryDocumentRef[] = [];

/**
 * Stable empty id list for the request arms that capture no visible set (the
 * dormant `review` arm, and a closed overlay). `orderCullDocuments` reads it as
 * "walk every document", which is what those arms have always done.
 */
const EMPTY_DOCUMENT_IDS: readonly string[] = [];

type CullRatingMutation = {
  readonly action: 'rating';
  readonly request: CullRequest;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly advance: boolean;
  readonly value: number | null;
};

type CullFlagMutation = {
  readonly action: 'flag';
  readonly request: CullRequest;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly advance: boolean;
  readonly value: 'pick' | 'reject' | null;
};

type CullPersistenceMutation = CullRatingMutation | CullFlagMutation;

type QueuedCullAction = {
  readonly request: CullRequest;
  readonly action: Exclude<CullAction, { type: 'consume' | 'close' }>;
};

type CullSide = 'reference' | 'challenger';

type CullSelection = {
  readonly index: number;
  readonly comparison: {
    readonly referenceId: string;
    readonly challengerId: string;
    readonly side: CullSide;
  } | null;
};

type CullCommit =
  | { readonly selection: CullSelection; readonly focusedId: string | null }
  | { readonly completion: string }
  | { readonly zoom: object };

function resolveCullSelection(selection: CullSelection, documents: readonly LibraryDocumentRef[]) {
  const comparison = selection.comparison;
  const referenceIndex = comparison ? documents.findIndex(({ id }) => id === comparison.referenceId) : -1;
  const challengerIndex = comparison ? documents.findIndex(({ id }) => id === comparison.challengerId) : -1;
  if (comparison && referenceIndex >= 0 && challengerIndex >= 0) {
    return { comparison, referenceIndex, challengerIndex, focusedIndex: comparison.side === 'reference' ? referenceIndex : challengerIndex };
  }
  // If a compared photo disappears, keep the remaining photo selected.
  const singleIndex = referenceIndex >= 0 || challengerIndex >= 0
    ? Math.max(referenceIndex, challengerIndex) : Math.max(0, Math.min(selection.index, documents.length - 1));
  return { comparison: null, referenceIndex: singleIndex, challengerIndex: -1, focusedIndex: singleIndex };
}

const CULL_INTERACTIVE_SELECTOR = 'button, a[href], input, select, textarea, summary, [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"]';
const OPEN_MODAL_SELECTOR = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-gimpshop-focus-layer="true"][data-state="open"]';
const CULL_DESKTOP_QUERY = '(min-width: 1024px)';
const CULL_VIEW_CONTROL = 'focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 rounded border px-2.5 text-[12px] aria-disabled:opacity-60';
const CULL_VIEW_PRESSED = 'border-accent bg-accent-surface text-primary';
const CULL_VIEW_RELEASED = 'border-border bg-input text-secondary hover:bg-hover hover:text-primary';

function useCullDesktop(): boolean {
  const [desktop, setDesktop] = useState(() => window.matchMedia?.(CULL_DESKTOP_QUERY).matches ?? window.innerWidth >= 1024);
  useEffect(() => {
    const query = window.matchMedia?.(CULL_DESKTOP_QUERY);
    if (!query) return;
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return desktop;
}

function isCullInteractiveTarget(target: EventTarget | null, root: HTMLElement | null): boolean {
  return target instanceof Element
    && root !== null
    && root.contains(target)
    && target.closest(CULL_INTERACTIVE_SELECTOR) !== null;
}

function hasOpenModalAboveCull(root: HTMLElement | null): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>(OPEN_MODAL_SELECTOR)).some((modal) => modal !== root);
}

/**
 * `CullMode` — the IMP10 immersive keyboard-first culling lightbox. A full-bleed
 * sibling of {@link ProjectHub} mounted directly under `#canvas-workspace` in
 * `CanvasView` (gated on `hubOpen && cullRequest`), NOT a child of
 * `ProjectDetail`'s scroll pane and NOT a Radix Dialog. It follows the hub's
 * `absolute inset-0` + root `onPointerDown` stopPropagation pattern so real
 * pointerdowns never reach the canvas pointer-capture path and swallow button
 * clicks. Split behind its own `React.lazy` boundary in `CanvasView` (it pulls in
 * the decode/tile preview pipeline the grid never needs).
 *
 * Propless (matching `ProjectsSection`'s convention): the overlay reads its target
 * off `useLibraryStore.cullRequest` — the project + start index — and rates / flags
 * straight through the store's `setDocumentRating`/`setDocumentFlag` mutators,
 * closing itself via `closeCull`.
 *
 * The keyboard model lives entirely in the pure {@link cullKeyAction} mapper
 * (unit-tested); this component just applies the returned action and, per
 * {@link cullActionAdvances}, auto-advances after a rate / flag. Mouse users get
 * the same reach through the filmstrip (jump), the rating stars, and the flag
 * buttons — all of which carry the seal and are exercised by wave-3 real-click
 * e2e.
 */
export function CullMode() {
  const cullRequest = useLibraryStore((state) => state.cullRequest);
  const closeCull = useLibraryStore((state) => state.closeCull);
  const setDocumentRating = useLibraryStore((state) => state.setDocumentRating);
  const setDocumentFlag = useLibraryStore((state) => state.setDocumentFlag);
  const actions = useOptionalCanvasActions();

  const projectId = cullRequest?.projectId ?? null;
  const project = useLibraryStore((state) =>
    projectId ? state.projects.find((candidate) => candidate.id === projectId) ?? null : null,
  );
  // The ids the grid was showing when Cull was pressed, in its own order. Walking
  // `project.documents` instead opened on the oldest photo (the grid's default
  // "Added" sort is newest-first) and stepped through tiles the filter hid.
  const requestedIds = cullRequest?.source === 'library' ? cullRequest.documentIds : EMPTY_DOCUMENT_IDS;
  const projectDocuments = project?.documents ?? EMPTY_DOCUMENTS;
  const documents = useMemo(
    () => orderCullDocuments(projectDocuments, requestedIds),
    [projectDocuments, requestedIds],
  );
  const documentsRef = useRef(documents);
  documentsRef.current = documents;
  const rememberPosition = cullRequest?.source === 'library' && cullRequest.rememberPosition === true;

  const count = documents.length;
  const rootRef = useRef<HTMLDivElement>(null);
  const filmRef = useRef<HTMLDivElement>(null);
  const continueWithoutSavingRef = useRef<HTMLButtonElement>(null);
  const retrySaveRef = useRef<HTMLButtonElement>(null);
  // The element focused when cull opened (the `data-cull-open` trigger), captured
  // once so focus can be restored to it on close/unmount.
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const [selection, setSelection] = useState<CullSelection>(() => {
    const savedId = rememberPosition && projectId ? readProjectGridView(projectId).cullPhotoId : undefined;
    const savedIndex = savedId === undefined ? -1 : documents.findIndex(ref => ref.id === savedId);
    const index = savedIndex >= 0 ? savedIndex : cullRequest?.initialIndex ?? 0;
    return { index: Math.max(0, Math.min(Math.floor(index), count - 1)), comparison: null };
  });
  const { comparison, referenceIndex, challengerIndex, focusedIndex: safeIndex } = resolveCullSelection(selection, documents);
  const current = documents[safeIndex] ?? null;
  const reference = documents[referenceIndex] ?? null;
  const challenger = documents[challengerIndex] ?? null;

  const currentPhotoId = current?.id;
  useLayoutEffect(() => {
    if (rememberPosition && projectId && currentPhotoId) {
      writeProjectGridView(projectId, { cullPhotoId: currentPhotoId });
    }
  }, [rememberPosition, projectId, currentPhotoId]);

  const arrivalHighlighted = useCullArrivalHighlight(current?.id ?? null);

  const desktop = useCullDesktop();
  const [zoomLocked, setZoomLocked] = useState(false);
  const referenceZoom = useCullPaneZoom(reference?.id ?? null);
  const challengerZoom = useCullPaneZoom(challenger?.id ?? null);
  const activeZoom = comparison?.side === 'challenger' ? challengerZoom : referenceZoom;
  const cacheRef = useCullPreviewCache();
  const referencePreview = useCullPreviewWorkflow(cacheRef, cullRequest, reference, referenceZoom.zoomed);
  const challengerPreview = useCullPreviewWorkflow(cacheRef, cullRequest, challenger, challengerZoom.zoomed);
  const retireReference = referencePreview.retire;
  const retireChallenger = challengerPreview.retire;
  useCullPreviewPrefetch(cacheRef, cullRequest, documents, challenger ? challengerIndex : referenceIndex,
    referenceIndex, referenceZoom.zoomed, challenger ? challengerZoom.zoomed : referenceZoom.zoomed);
  const currentIdRef = useRef<string | null>(current?.id ?? null);
  const selectionEpochRef = useRef(0);
  useLayoutEffect(() => {
    const id = current?.id ?? null;
    if (currentIdRef.current !== id) {
      currentIdRef.current = id;
      selectionEpochRef.current += 1;
    }
  }, [current?.id]);
  const cullRequestRef = useRef(cullRequest);
  cullRequestRef.current = cullRequest;
  const onFocusedPreviewRemoved = useCallback((previous: HTMLElement) => {
    const root = rootRef.current;
    // Ref detachment precedes removal, so only the disappearing focused control
    // hands focus to the connected Cull root; async settlement never moves it.
    if (
      root?.isConnected
      && root.contains(previous)
      && cullRequestRef.current !== null
      && useLibraryStore.getState().cullRequest === cullRequestRef.current
      && !hasOpenModalAboveCull(root)
    ) {
      root.focus();
    }
  }, []);
  const mountedRef = useRef(true);
  const persistencePendingRef = useRef(false);
  const pendingMutationRef = useRef<{ mutation: CullPersistenceMutation; selectionEpoch: number } | null>(null);
  const persistenceFailureRef = useRef<CullPersistenceMutation | null>(null);
  const queuedCloseRef = useRef<CullPersistenceMutation | null>(null);
  const focusQueuedFailureRef = useRef(false);
  const actionQueueRef = useRef<QueuedCullAction[]>([]);
  const selectionCommitRef = useRef<CullCommit | null>(null);
  const [zoomCommit, setZoomCommit] = useState<object | null>(null);
  const [, setQueueRevision] = useState(0);

  const [persistenceFailure, setPersistenceFailure] = useState<CullPersistenceMutation | null>(null);
  const [persistencePending, setPersistencePending] = useState<CullPersistenceMutation | null>(null);
  const [queuedClose, setQueuedClose] = useState<CullPersistenceMutation | null>(null);
  const [completedDocumentId, setCompletedDocumentId] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveStatusGeneration, setLiveStatusGeneration] = useState(0);
  const announcedDocumentIdRef = useRef<string | null>(current?.id ?? null);

  const rating = current ? documentRating(current) : null;
  const flag = current ? documentFlag(current) : null;
  const isComplete = completedDocumentId === current?.id;
  const currentPending = persistencePending?.request === cullRequest ? persistencePending : null;
  const hasQueuedActions = actionQueueRef.current.length > 0;
  const interactionBlocked = persistencePending !== null || hasQueuedActions || persistenceFailure !== null || isComplete;

  // A pending close waits for its exact write; a failed write keeps the existing
  // Retry/Continue choice, while Close Now is the explicit way to leave early.
  const onClose = useCallback(() => {
    if (persistenceFailureRef.current && count > 0) {
      continueWithoutSavingRef.current?.focus();
      return;
    }
    actionQueueRef.current = [];
    const pending = pendingMutationRef.current;
    if (
      pending
      && count > 0
      && pending.mutation.request === cullRequestRef.current
      && pending.mutation.documentId === currentIdRef.current
      && pending.selectionEpoch === selectionEpochRef.current
    ) {
      queuedCloseRef.current = pending.mutation;
      setQueuedClose(pending.mutation);
      return;
    }
    closeCull();
  }, [closeCull, count]);

  const closeNow = useCallback(() => {
    actionQueueRef.current = [];
    const pending = pendingMutationRef.current;
    if (!pending || pending.mutation.request !== cullRequestRef.current) {
      onClose();
      return;
    }
    queuedCloseRef.current = null;
    setQueuedClose(null);
    closeCull();
  }, [closeCull, onClose]);

  useLayoutEffect(() => {
    if (persistenceFailure && focusQueuedFailureRef.current) {
      focusQueuedFailureRef.current = false;
      retrySaveRef.current?.focus();
    }
  }, [persistenceFailure]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      actionQueueRef.current = [];
      selectionCommitRef.current = null;
      queuedCloseRef.current = null;
      focusQueuedFailureRef.current = false;
    };
  }, []);

  useEffect(() => {
    // A new overlay request owns a different selection and cannot retry the
    // previous request's failed write or drain its queued keys.
    actionQueueRef.current = [];
    selectionCommitRef.current = null;
    persistenceFailureRef.current = null;
    setPersistenceFailure(null);
    queuedCloseRef.current = null;
    setQueuedClose(null);
    focusQueuedFailureRef.current = false;
  }, [cullRequest]);

  const commitSelection = useCallback((next: CullSelection) => {
    const visibleDocuments = documentsRef.current;
    const destination = resolveCullSelection(next, visibleDocuments);
    const nextReference = visibleDocuments[destination.referenceIndex]?.id ?? null;
    const nextChallenger = visibleDocuments[destination.challengerIndex]?.id ?? null;
    selectionCommitRef.current = { selection: next, focusedId: visibleDocuments[destination.focusedIndex]?.id ?? null };

    const referenceId = reference?.id ?? null;
    const challengerId = challenger?.id ?? null;
    const carryZoom = desktop && zoomLocked;
    if (nextReference !== referenceId) {
      const position = nextReference === challengerId ? challengerZoom.capture(challengerPreview.showingDisplayFallback)
        : carryZoom ? referenceZoom.capture(referencePreview.showingDisplayFallback) : null;
      referenceZoom.moveTo(nextReference, position);
      retireReference();
    }
    if (nextChallenger !== challengerId) {
      const position = nextChallenger === referenceId ? referenceZoom.capture(referencePreview.showingDisplayFallback)
        : carryZoom ? challengerZoom.capture(challengerPreview.showingDisplayFallback) : null;
      challengerZoom.moveTo(nextChallenger, position);
      retireChallenger();
    }
    if (comparison && !destination.comparison && document.activeElement instanceof HTMLElement
      && document.activeElement.closest('[data-cull-pane]')) {
      onFocusedPreviewRemoved(document.activeElement);
    }
    setSelection(next);
  }, [challenger?.id, challengerPreview.showingDisplayFallback, challengerZoom, comparison, desktop, onFocusedPreviewRemoved,
    reference?.id, referencePreview.showingDisplayFallback, referenceZoom, retireChallenger, retireReference, zoomLocked]);

  const selectionBlocked = useCallback(() => selectionCommitRef.current !== null
    || persistencePendingRef.current || persistenceFailureRef.current !== null
    || actionQueueRef.current.length > 0 || completedDocumentId !== null, [completedDocumentId]);

  const navigate = useCallback((delta: number, allowPending = false) => {
    if (selectionCommitRef.current || ((persistencePendingRef.current || persistenceFailureRef.current) && !allowPending) || completedDocumentId !== null) return;
    const visibleDocuments = documentsRef.current;
    const start = comparison ? challengerIndex : safeIndex;
    let nextIndex = start + delta;
    if (comparison && visibleDocuments[nextIndex]?.id === comparison.referenceId) nextIndex += delta;
    const next = visibleDocuments[nextIndex];
    if (!next) return;
    commitSelection(comparison
      ? { ...selection, comparison: { ...comparison, challengerId: next.id } }
      : { index: nextIndex, comparison: null });
  }, [challengerIndex, commitSelection, comparison, completedDocumentId, safeIndex, selection]);

  const selectIndex = useCallback((nextIndex: number) => {
    if (selectionBlocked()) return;
    const next = documentsRef.current[nextIndex];
    if (!next || nextIndex === safeIndex) return;
    if (!comparison) {
      commitSelection({ index: nextIndex, comparison: null });
      return;
    }
    const pair: CullSelection['comparison'] = next.id === comparison.referenceId
      ? { ...comparison, side: 'reference' }
      : { ...comparison, challengerId: next.id, side: 'challenger' };
    commitSelection({ ...selection, comparison: pair });
  }, [commitSelection, comparison, safeIndex, selection, selectionBlocked]);

  const selectSide = (side: CullSide) => {
    if (!comparison || comparison.side === side || selectionBlocked()) return;
    commitSelection({ ...selection, comparison: { ...comparison, side } });
  };

  const pinChallenger = () => {
    if (!comparison || selectionBlocked()) return;
    rootRef.current?.focus();
    commitSelection({
      index: challengerIndex,
      comparison: { referenceId: comparison.challengerId, challengerId: comparison.referenceId, side: 'reference' },
    });
  };

  const toggleCompare = useCallback(() => {
    if (!desktop || !current) return;
    if (comparison) {
      commitSelection({ index: safeIndex, comparison: null });
      return;
    }
    const next = documentsRef.current[safeIndex + 1] ?? documentsRef.current[safeIndex - 1];
    if (next) {
      commitSelection({
        index: safeIndex,
        comparison: { referenceId: current.id, challengerId: next.id, side: 'reference' },
      });
    }
  }, [commitSelection, comparison, current, desktop, safeIndex]);

  const commitZoom = useCallback((change: () => void) => {
    const zoom = {};
    selectionCommitRef.current = { zoom };
    change();
    setZoomCommit(zoom);
  }, []);

  const toggleZoomLock = useCallback(() => {
    if (desktop) commitZoom(() => setZoomLocked((locked) => !locked));
  }, [commitZoom, desktop]);

  // --- Rate / flag, with persistence before mapper-defined auto-advance ---
  const persistMutation = useCallback(async (mutation: CullPersistenceMutation) => {
    if (selectionCommitRef.current || persistencePendingRef.current || cullRequestRef.current !== mutation.request || (persistenceFailureRef.current && persistenceFailureRef.current !== mutation)) {
      return;
    }
    const request = mutation.request;
    const selectionEpoch = selectionEpochRef.current;
    persistencePendingRef.current = true;
    pendingMutationRef.current = { mutation, selectionEpoch };
    persistenceFailureRef.current = null;
    setPersistenceFailure(null);
    setPersistencePending(mutation);
    try {
      if (mutation.action === 'rating') {
        await setDocumentRating(request.projectId, mutation.documentId, mutation.value);
      } else {
        await setDocumentFlag(request.projectId, mutation.documentId, mutation.value);
      }
      // Store ownership changes synchronously when Close Now or another surface
      // closes Cull, before this component's request ref re-renders.
      const currentMutation = mountedRef.current
        && cullRequestRef.current === request
        && useLibraryStore.getState().cullRequest === request
        && currentIdRef.current === mutation.documentId
        && selectionEpochRef.current === selectionEpoch;
      if (!currentMutation) {
        actionQueueRef.current = [];
      }
      if (queuedCloseRef.current === mutation && currentMutation) {
        actionQueueRef.current = [];
        queuedCloseRef.current = null;
        setQueuedClose(null);
        closeCull();
        return;
      }
      if (mutation.advance && currentMutation) {
        if (documentsRef.current.at(-1)?.id === mutation.documentId) {
          actionQueueRef.current = [];
          selectionCommitRef.current = { completion: mutation.documentId };
          setCompletedDocumentId(mutation.documentId);
          setLiveStatus(cullCompleteStatus(mutation.documentTitle));
          setLiveStatusGeneration((generation) => generation + 1);
        } else {
          navigate(1, true);
        }
      }
    } catch {
      actionQueueRef.current = [];
      const queuedCloseForMutation = queuedCloseRef.current === mutation;
      if (queuedCloseForMutation) {
        queuedCloseRef.current = null;
        setQueuedClose(null);
      }
      if (
        mountedRef.current
        && cullRequestRef.current === request
        && useLibraryStore.getState().cullRequest === request
        && currentIdRef.current === mutation.documentId
        && selectionEpochRef.current === selectionEpoch
      ) {
        focusQueuedFailureRef.current = queuedCloseForMutation;
        persistenceFailureRef.current = mutation;
        setPersistenceFailure(mutation);
      } else {
        actions?.showToast(cullPersistenceFailure(mutation.action, mutation.documentTitle), 'error');
      }
    } finally {
      if (pendingMutationRef.current?.mutation === mutation) pendingMutationRef.current = null;
      if (queuedCloseRef.current === mutation) {
        queuedCloseRef.current = null;
        setQueuedClose(null);
      }
      persistencePendingRef.current = false;
      if (mountedRef.current && cullRequestRef.current === request) {
        setPersistencePending(null);
        if (actionQueueRef.current.length > 0) {
          setQueueRevision((revision) => revision + 1);
        }
      }
    }
  }, [actions, closeCull, navigate, setDocumentFlag, setDocumentRating]);

  const applyRating = useCallback((value: number | null, advance: boolean) => {
    const request = cullRequestRef.current;
    if (!current || !request || isComplete || persistenceFailureRef.current) {
      return;
    }
    void persistMutation({
      action: 'rating',
      request,
      advance,
      documentId: current.id,
      documentTitle: current.title,
      value,
    });
  }, [current, isComplete, persistMutation]);

  const applyFlag = useCallback((value: 'pick' | 'reject' | null, advance: boolean) => {
    const request = cullRequestRef.current;
    if (!current || !request || isComplete || persistenceFailureRef.current) {
      return;
    }
    void persistMutation({
      action: 'flag',
      request,
      advance,
      documentId: current.id,
      documentTitle: current.title,
      value,
    });
  }, [current, isComplete, persistMutation]);

  const continueWithoutSaving = useCallback(() => {
    const failed = persistenceFailureRef.current;
    if (persistencePendingRef.current || !failed) {
      return;
    }
    const canAdvance = failed.advance
      && cullRequestRef.current === failed.request
      && currentIdRef.current === failed.documentId;
    persistenceFailureRef.current = null;
    setPersistenceFailure(null);
    if (canAdvance) {
      navigate(1);
    }
    rootRef.current?.focus();
  }, [navigate]);

  const executeKeyboardAction = useCallback((action: Exclude<CullAction, { type: 'consume' | 'close' }>) => {
    const advance = cullActionAdvances(action, comparison !== null);
    switch (action.type) {
      case 'zoom':
        commitZoom(activeZoom.toggle);
        break;
      case 'compare':
        toggleCompare();
        break;
      case 'lock-zoom':
        toggleZoomLock();
        break;
      case 'navigate':
        navigate(action.delta);
        break;
      case 'rate':
        applyRating(action.rating, advance);
        break;
      case 'clear-rating':
        applyRating(null, advance);
        break;
      case 'flag':
        applyFlag(action.flag, advance);
        break;
      case 'clear-flag':
        applyFlag(null, advance);
        break;
    }
  }, [activeZoom.toggle, applyFlag, applyRating, commitZoom, comparison, navigate, toggleCompare, toggleZoomLock]);

  // Navigation from an async save may commit after a discrete key or a store update.
  // Only the intended selection's commit releases queued keys; an unrelated commit
  // must not apply them to the photo the preceding key just marked.
  // It runs after every commit on purpose; each run shifts one queued key, so the re-render it requests is bounded by
  // the queue length.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberate every-commit drain, bounded by the queue length
  useLayoutEffect(() => {
    const destination = selectionCommitRef.current;
    if (destination) {
      if ('selection' in destination) {
        if (destination.selection !== selection) return;
        if (destination.focusedId !== (current?.id ?? null) || selection.comparison !== comparison) {
          actionQueueRef.current = [];
        }
      } else if ('completion' in destination) {
        if (destination.completion !== completedDocumentId) return;
      } else if (destination.zoom !== zoomCommit) {
        return;
      }
      selectionCommitRef.current = null;
    }
    if (selection.comparison && (!desktop || !comparison)) {
      actionQueueRef.current = [];
      commitSelection({ index: safeIndex, comparison: null });
      return;
    }
    if (actionQueueRef.current.length === 0 || persistencePendingRef.current) {
      return;
    }
    if (
      persistenceFailureRef.current !== null
      || queuedCloseRef.current !== null
      || completedDocumentId !== null
    ) {
      actionQueueRef.current = [];
      return;
    }
    const next = actionQueueRef.current.shift();
    if (!next) {
      return;
    }
    if (next.request !== cullRequestRef.current || useLibraryStore.getState().cullRequest !== next.request) {
      actionQueueRef.current = [];
      return;
    }
    executeKeyboardAction(next.action);
    if (!persistencePendingRef.current && actionQueueRef.current.length > 0) {
      setQueueRevision((revision) => revision + 1);
    }
  });

  // The listener reads the latest render through refs updated at commit. Re-binding it in a passive effect left a
  // window after a save advanced to the next photo where a fast key still ran the previous render's action and wrote
  // its rating or flag to the photo just left.
  const keyHandlersRef = useRef({ executeKeyboardAction, isComplete, onClose });
  useLayoutEffect(() => {
    keyHandlersRef.current = { executeKeyboardAction, isComplete, onClose };
  });

  // --- Scoped keyboard listener (mounted lifetime only) ---
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { executeKeyboardAction, isComplete, onClose } = keyHandlersRef.current;
      // Never swallow keys typed into an input / textarea / select / contenteditable
      // (a rename field, a notes box a Radix dialog floats above cull, …). The whole
      // cull key model is single-character shortcuts, none of which should fire while
      // the user is typing. Deliberately NOT the keymap's isEditableTarget: its
      // shortcut-boundary selector counts [role="dialog"]/[role="listbox"] as
      // editable — which matches cull's own self-focused root and filmstrip and
      // would swallow every cull key.
      if (isTextEntryTarget(event.target)) {
        return;
      }
      if (event.key !== 'Escape' && (event.metaKey || event.ctrlKey || event.altKey)) return;
      const action = cullKeyAction(event.key);
      if (!action) {
        // Leave Enter (activate a focused button) and Tab (the focus trap) alone.
        return;
      }
      // Space is a native activation key for focused controls. Other mapped Cull
      // keys remain active on a filmstrip option or control, avoiding root-only use.
      if (event.key === ' ' && isCullInteractiveTarget(event.target, rootRef.current)) {
        return;
      }
      // A portalled dialog or focus layer owns every shortcut until it settles.
      // Without this boundary, a cull key can mutate the photo behind a review.
      if (hasOpenModalAboveCull(rootRef.current)) {
        return;
      }
      // Own every mapped key: prevent Space from scrolling / activating a focused
      // button and stop the hub's global Esc handler from also firing.
      event.preventDefault();
      event.stopPropagation();

      if (event.repeat && (action.type === 'compare' || action.type === 'lock-zoom')) return;

      if (isComplete && action.type !== 'close') {
        return;
      }

      if (action.type === 'consume') {
        // Digits 6–9: already prevented / stopped above; swallow so the global
        // keymap can't set background layer opacity mid-cull. No state change.
        return;
      }
      if (action.type === 'close') {
        onClose();
        return;
      }
      if (persistenceFailureRef.current !== null || queuedCloseRef.current !== null) {
        return;
      }
      const request = cullRequestRef.current;
      if (!request) {
        return;
      }
      if (selectionCommitRef.current || persistencePendingRef.current || actionQueueRef.current.length > 0) {
        actionQueueRef.current.push({ request, action });
        setQueueRevision((revision) => revision + 1);
        return;
      }
      executeKeyboardAction(action);
    };
    // Capture phase so the overlay wins the key before the hub's window-level Esc
    // handler (which would otherwise pop back to the grid instead of closing us).
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Capture the trigger (the `data-cull-open` button) that had focus when cull
  // opened, then restore focus to it on unmount so keyboard users land back where
  // they left off. Mount-only — the target is fixed for the overlay's lifetime.
  useEffect(() => {
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    return () => {
      restoreFocusRef.current?.focus?.();
    };
  }, []);

  // Focus the overlay on mount so the first Tab lands inside it; close if the set
  // is empty (nothing to cull).
  useEffect(() => {
    if (count === 0) {
      onClose();
      return;
    }
    rootRef.current?.focus();
  }, [count, onClose]);

  // Keep the current filmstrip item scrolled into view as culling advances.
  useEffect(() => {
    const strip = filmRef.current;
    const active = strip?.querySelector<HTMLElement>('[data-cull-film-current="true"]');
    active?.scrollIntoView({ block: 'nearest', inline: 'center' });
    // A filmstrip selection can move the roving option while it owns focus.
    // Keep focus on the replacement instead of leaving it at tabIndex -1.
    if (strip?.contains(document.activeElement)) {
      active?.focus();
    }
  }, [safeIndex]);

  useEffect(() => {
    if (!current || announcedDocumentIdRef.current === current.id) {
      return;
    }
    announcedDocumentIdRef.current = current.id;
    setLiveStatus(cullCurrentPhotoStatus(current.title, safeIndex + 1, count, {
      flag: documentFlag(current),
      rating: documentRating(current),
    }));
  }, [count, current, safeIndex]);

  useEffect(() => {
    if (completedDocumentId !== null && completedDocumentId !== current?.id) {
      setCompletedDocumentId(null);
    }
  }, [completedDocumentId, current?.id]);

  const reenterFinalPhoto = useCallback(() => {
    setCompletedDocumentId(null);
    setLiveStatus('');
    rootRef.current?.focus();
  }, []);

  // Simple focus trap: wrap Tab / Shift+Tab within the overlay's focusables.
  const handleTrapKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') {
      return;
    }
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const focusables = Array.from(
      root.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      // Exclude the roving-tabindex filmstrip options that aren't current: they
      // are `button`s (so the selector matches them) but carry tabIndex -1, so
      // the browser skips them on Tab. Counting them here would put the trap's
      // `last` on a non-tabbable button and let focus escape the overlay.
    ).filter((element) => element !== root && element.tabIndex !== -1);
    if (focusables.length === 0) {
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const activeElement = document.activeElement as HTMLElement | null;
    if (event.shiftKey && (activeElement === first || activeElement === root)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // The counter keeps its byte-identical "N of M" text (a wave-1 e2e contract);
  // the project + document title and the rating/flag state read out beside it.
  const counterLabel = useMemo(
    () => (count === 0 ? '' : `${(safeIndex + 1).toString()} of ${count.toString()}`),
    [safeIndex, count],
  );
  const ratingFlagReadout = useMemo(() => {
    const parts: string[] = [];
    parts.push(rating !== null ? '★'.repeat(rating) : 'Unrated');
    if (flag === 'pick') {
      parts.push('Pick');
    } else if (flag === 'reject') {
      parts.push('Reject');
    }
    return parts.join(' · ');
  }, [rating, flag]);

  if (!current) {
    return null;
  }

  const keyLegend = comparison ? CULL_COMPARE_KEY_LEGEND : desktop ? CULL_KEY_LEGEND : CULL_COMPACT_KEY_LEGEND;
  const renderPane = (side: CullSide, photo: LibraryDocumentRef) => {
    const isReference = side === 'reference';
    const sideLabel = isReference ? CULL_COMPARE_REFERENCE : CULL_COMPARE_CHALLENGER;
    const focused = comparison === null || comparison.side === side;
    const focusLabel = cullFocusPhoto(sideLabel, photo.title);
    const zoom = isReference ? referenceZoom : challengerZoom;
    const heading = comparison ? (
      <div className="flex min-w-0 items-center gap-1.5 rounded bg-panel">
        <button
          aria-disabled={interactionBlocked}
          aria-label={focusLabel}
          aria-pressed={focused}
          className="focus-ring flex h-7 min-w-0 flex-1 items-center gap-2 rounded px-2 text-left text-[12px] text-secondary hover:bg-hover aria-pressed:text-primary"
          data-cull-focus-side={side}
          onClick={() => selectSide(side)}
          onFocus={() => selectSide(side)}
          title={photo.title}
          type="button"
        >
          <span className="shrink-0 font-medium">{sideLabel}</span>
          <span className="truncate">{photo.title}</span>
        </button>
        {isReference ? null : (
          <button
            aria-disabled={interactionBlocked}
            className="focus-ring inline-flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary aria-disabled:opacity-60"
            onClick={pinChallenger}
            type="button"
          >
            <Pin aria-hidden="true" className="h-3.5 w-3.5" />
            {CULL_COMPARE_PIN}
          </button>
        )}
      </div>
    ) : null;
    return (
      <CullPreviewPane
        arrivalHighlighted={focused && arrivalHighlighted && !comparison}
        current={photo}
        focused={focused}
        heading={heading}
        onFocusedControlRemoved={onFocusedPreviewRemoved}
        onZoom={() => { if (!selectionBlocked()) commitZoom(zoom.toggle); }}
        preview={isReference ? referencePreview : challengerPreview}
        select={focused ? undefined : () => selectSide(side)}
        selectLabel={focused ? undefined : focusLabel}
        side={comparison ? side : undefined}
        zoom={zoom}
      />
    );
  };

  return (
    <div
      aria-label="Cull mode"
      aria-modal="true"
      // OPAQUE bg-app (no /98 + backdrop-blur): a full-bleed sibling of ProjectHub,
      // it reads as a place, not an overlay — nothing may ghost through.
      className="absolute inset-0 z-40 flex flex-col bg-app"
      data-cull-mode="true"
      // Seal: the overlay lives inside #canvas-workspace, whose pointer handlers
      // run while a document is live; without this, real pointerdowns reach the
      // canvas pointer-capture path and swallow the button clicks below.
      onKeyDown={handleTrapKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
      ref={rootRef}
      role="dialog"
      tabIndex={-1}
    >
      {/* Control bar: Close, project + counter, live rating / flag readout, controls */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-panel px-2 py-2 sm:h-12 sm:flex-nowrap sm:px-4 sm:py-0">
        <div className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden max-[479px]:order-1">
          {project ? (
            <span
              className="min-w-0 max-w-[9rem] shrink truncate text-[12px] font-medium text-secondary sm:max-w-[13rem]"
              title={project.name}
            >
              {project.name}
            </span>
          ) : null}
          <span className="numeric shrink-0 text-[12px] text-secondary" data-cull-counter="true">
            {counterLabel}
          </span>
          <span
            className="min-w-0 flex-1 truncate text-[13px] font-semibold text-primary sm:min-w-[8rem]"
            data-cull-photo-title="true"
            title={current.title}
          >
            {current.title}
          </span>
          <span className="shrink-0 text-[12px] text-secondary" data-cull-readout="true">
            {ratingFlagReadout}
          </span>
        </div>
        <span aria-atomic="true" className="sr-only" data-cull-current-status="true" data-cull-status-generation={liveStatusGeneration.toString()} role="status">{liveStatus}</span>

        <div aria-busy={persistencePending ? true : undefined} className="flex shrink-0 items-center gap-1 max-[479px]:order-3 max-[479px]:w-full max-[479px]:justify-center" role="group" aria-label="Rate this document" data-cull-rating="true">
          {[1, 2, 3, 4, 5].map((star) => {
            const filled = rating !== null && star <= rating;
            return (
              <button
                aria-label={`Rate ${star === 1 ? '1 star' : `${star.toString()} stars`}`}
                aria-pressed={filled}
                className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:text-warn aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                data-cull-rating-star={star.toString()}
                aria-disabled={interactionBlocked}
                data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
                key={star}
                // Clicking the current rating clears it (matches the tile control);
                // clicking a different star sets it. Clicks never auto-advance —
                // only the keyboard cull keys do — so the user can keep adjusting.
                onClick={() => { if (!selectionBlocked()) applyRating(rating === star ? null : star, false); }}
                type="button"
              >
                <Star aria-hidden="true" className={'h-4 w-4 ' + (filled ? 'fill-warn text-warn' : '')} />
              </button>
            );
          })}
        </div>

        <div aria-busy={persistencePending ? true : undefined} className="flex shrink-0 items-center gap-1 max-[479px]:order-4" role="group" aria-label="Flag this document" data-cull-flag="true">
          <button
            aria-label="Flag as pick"
            aria-pressed={flag === 'pick'}
            className={
              'focus-ring inline-flex h-7 min-w-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors duration-150 ease-pro aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:min-w-10 ' +
              (flag === 'pick'
                ? 'border-accent bg-accent-surface text-primary'
                : 'border-border bg-input text-secondary hover:bg-hover hover:text-primary')
            }
            data-cull-flag-pick="true"
            aria-disabled={interactionBlocked}
            data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
            onClick={() => { if (!selectionBlocked()) applyFlag(flag === 'pick' ? null : 'pick', false); }}
            type="button"
          >
            <Flag aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'pick' ? 'fill-accent text-accent' : '')} />
            Pick
          </button>
          <button
            aria-label="Flag as reject"
            aria-pressed={flag === 'reject'}
            className={
              'focus-ring inline-flex h-7 min-w-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors duration-150 ease-pro aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:min-w-10 ' +
              (flag === 'reject'
                ? 'border-danger bg-danger-surface text-primary'
                : 'border-border bg-input text-secondary hover:bg-hover hover:text-primary')
            }
            data-cull-flag-reject="true"
            aria-disabled={interactionBlocked}
            data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
            onClick={() => { if (!selectionBlocked()) applyFlag(flag === 'reject' ? null : 'reject', false); }}
            type="button"
          >
            <Flag aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'reject' ? 'fill-danger text-danger' : '')} />
            Reject
          </button>
        </div>

        <div aria-busy={persistencePending ? true : undefined} className="flex shrink-0 items-center gap-1 max-[479px]:order-4" aria-label="Navigate documents" role="group">
          <button aria-disabled={interactionBlocked} aria-label={comparison ? CULL_COMPARE_PREVIOUS : 'Previous document'} className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-input text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-wait aria-disabled:opacity-60" data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined} onClick={() => { if (!selectionBlocked()) navigate(-1); }} type="button">
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </button>
          <button aria-disabled={interactionBlocked} aria-label={comparison ? CULL_COMPARE_NEXT : 'Next document'} className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-input text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-wait aria-disabled:opacity-60" data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined} onClick={() => { if (!selectionBlocked()) navigate(1); }} type="button">
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {desktop && count > 1 ? (
          <button
            aria-disabled={interactionBlocked}
            aria-keyshortcuts="C"
            aria-pressed={comparison !== null}
            className={`${CULL_VIEW_CONTROL} ${comparison ? CULL_VIEW_PRESSED : CULL_VIEW_RELEASED}`}
            onClick={() => { if (!selectionBlocked()) toggleCompare(); }}
            title={CULL_COMPARE_HINT}
            type="button"
          >
            <Columns2 aria-hidden="true" className="h-3.5 w-3.5" />
            {CULL_COMPARE}
          </button>
        ) : null}

        {desktop ? (
          <button
            aria-disabled={interactionBlocked}
            aria-keyshortcuts="L"
            aria-pressed={zoomLocked}
            className={`${CULL_VIEW_CONTROL} ${zoomLocked ? CULL_VIEW_PRESSED : CULL_VIEW_RELEASED}`}
            onClick={() => { if (!selectionBlocked()) toggleZoomLock(); }}
            title={CULL_LOCK_ZOOM_HINT}
            type="button"
          >
            <Lock aria-hidden="true" className="h-3.5 w-3.5" />
            {CULL_LOCK_ZOOM}
          </button>
        ) : null}

        <button
          aria-disabled={persistenceFailure !== null}
          aria-label="Close cull mode"
          className="focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-60 max-[479px]:order-2"
          data-cull-close="true"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
          Close
        </button>
      </header>

      {/* Secondary bar: save recovery, active save status, or the desktop key legend.
          Keeping save feedback out of the primary header prevents long filenames from
          compressing and overlapping the photo title, rating stars, and flag buttons. */}
      {persistenceFailure ? (
        <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-2 border-b border-danger bg-danger-surface px-2 py-1 sm:px-4" data-cull-persistence-error="true" role="alert">
          <span className="min-w-0 flex-1 break-words text-[11px] leading-4 text-primary">{cullPersistenceFailure(persistenceFailure.action, persistenceFailure.documentTitle)}</span>
          <button
            aria-label={cullPersistenceRetryLabel(persistenceFailure.action, persistenceFailure.documentTitle)}
            className="focus-ring shrink-0 rounded border border-danger px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-danger-surface-strong [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10"
            onClick={() => void persistMutation(persistenceFailure)}
            ref={retrySaveRef}
            type="button"
          >
            Retry
          </button>
          <button
            aria-label={cullPersistenceContinueLabel(persistenceFailure.action, persistenceFailure.documentTitle)}
            className="focus-ring shrink-0 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-10"
            data-cull-persistence-continue="true"
            onClick={continueWithoutSaving}
            ref={continueWithoutSavingRef}
            type="button"
          >
            {CULL_PERSISTENCE_CONTINUE_LABEL}
          </button>
        </div>
      ) : currentPending ? (
        <div className="flex min-h-7 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-panel px-2 py-1 sm:flex-nowrap sm:px-4" data-cull-persistence-saving="true">
          <span
            aria-live={queuedClose === currentPending ? 'polite' : 'off'}
            className="min-w-0 shrink truncate text-[11px] leading-4 text-secondary"
            role={queuedClose === currentPending ? 'status' : undefined}
          >
            {queuedClose === currentPending
              ? cullPersistenceClosingAfterSave(currentPending.action, currentPending.documentTitle)
              : cullPersistenceSaving(currentPending.action, currentPending.documentTitle)}
          </span>
          <button
            aria-label={cullPersistenceCloseNowLabel(currentPending.action, currentPending.documentTitle)}
            className="focus-ring inline-flex h-6 shrink-0 items-center rounded border border-border bg-panel-raised px-2.5 text-[11px] font-medium text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
            data-cull-close-now="true"
            onClick={closeNow}
            type="button"
          >
            {CULL_PERSISTENCE_CLOSE_NOW_LABEL}
          </button>
          <span className="min-w-0 truncate text-[10px] leading-4 text-muted">
            {CULL_PERSISTENCE_CLOSE_NOW_EXPLANATION}
          </span>
        </div>
      ) : (
        <div className="hidden h-6 shrink-0 items-center border-b border-border bg-panel px-4 sm:flex">
          <span
            className="min-w-0 truncate text-[10px] text-muted"
            data-cull-key-legend="true"
            title={keyLegend}
          >
            {keyLegend}
          </span>
        </div>
      )}

      <div className={`flex min-h-0 flex-1 gap-3 overflow-hidden bg-canvas ${comparison ? 'p-3' : 'p-6'}`} data-cull-preview="true">
        {reference ? renderPane('reference', reference) : null}
        {challenger ? renderPane('challenger', challenger) : null}
      </div>

      {isComplete ? (
        <section className="flex shrink-0 items-center justify-center gap-3 border-t border-success-border bg-success-surface px-4 py-2" data-cull-complete="true">
          <div className="min-w-0 text-center">
            <h2 className="text-[12px] font-semibold text-primary">{CULL_COMPLETE_HEADING}</h2>
            <p className="text-[11px] text-secondary">{CULL_COMPLETE_BODY}</p>
          </div>
          <button className="focus-ring shrink-0 rounded border border-success-border bg-panel-raised px-2.5 py-1 text-[12px] font-medium text-primary hover:bg-hover" data-cull-reenter="true" onClick={reenterFinalPhoto} type="button">
            {CULL_REENTER_LABEL}
          </button>
        </section>
      ) : null}

      {/* Filmstrip */}
      <div
        aria-busy={persistencePending ? true : undefined}
        aria-label="Documents to cull"
        className="shrink-0 overflow-x-auto border-t border-border bg-panel px-3 py-2.5"
        data-cull-film="true"
        ref={filmRef}
        // Roving-tabindex listbox: the filmstrip is a single Tab stop — only the
        // current thumbnail is tabbable, and the global cull keys (which move
        // `index`) move the tabbable stop with it. Arrow keys are owned by the
        // window-capture keydown, not the browser's default option roving.
        role="listbox"
      >
        <div className="flex items-stretch gap-2">
          {documents.map((ref, itemIndex) => {
            const isCurrent = itemIndex === safeIndex;
            const itemRating = documentRating(ref);
            const itemFlag = documentFlag(ref);
            return (
              <button
                aria-label={`Cull ${cullPhotoIdentity(ref.title, { flag: itemFlag, rating: itemRating })}`}
                aria-selected={isCurrent}
                className={
                  'focus-ring group relative h-[108px] w-[144px] shrink-0 overflow-hidden rounded border transition-colors duration-150 ease-pro aria-disabled:cursor-wait aria-disabled:opacity-60 ' +
                  (isCurrent ? 'border-accent ring-2 ring-accent' : 'border-border hover:border-secondary')
                }
                data-cull-film-current={isCurrent ? 'true' : undefined}
                data-cull-film-item={ref.id}
                aria-disabled={interactionBlocked}
                data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
                key={ref.id}
                onClick={() => selectIndex(itemIndex)}
                role="option"
                // Roving tabindex: only the current option is tabbable, so the
                // filmstrip is one Tab stop and cull's arrow keys move it.
                tabIndex={isCurrent ? 0 : -1}
                type="button"
              >
                <LibraryThumbnailImage
                  className="h-full w-full object-cover"
                  fallback={(
                    <div className="grid h-full w-full place-items-center bg-input text-muted">
                      <ImageIcon aria-hidden="true" className="h-6 w-6" />
                    </div>
                  )}
                  value={ref.thumbnail}
                />
                {itemFlag ? (
                  <span
                    className={
                      'absolute right-1 top-1 rounded border px-1 py-0.5 text-[8px] font-semibold text-primary ' +
                      (itemFlag === 'pick'
                        ? 'border-accent bg-accent-surface'
                        : 'border-danger bg-danger-surface')
                    }
                  >
                    {itemFlag === 'pick' ? 'Pick' : 'Reject'}
                  </span>
                ) : null}
                {itemRating !== null ? (
                  <span className="numeric absolute bottom-1 left-1 rounded bg-black/60 px-1 py-0.5 text-[8px] font-medium text-amber-300">
                    {'★'.repeat(itemRating)}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default CullMode;
