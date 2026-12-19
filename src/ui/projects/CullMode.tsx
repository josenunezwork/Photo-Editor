import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronLeft, ChevronRight, Columns2, Flag, Keyboard, Lock, Pin, Star, X } from 'lucide-react';

import { cullActionAdvances, cullKeyAction, type CullAction } from '@/lib/shell/cullKeys';
import { isTextEntryTarget } from '@/lib/shell/keymap';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore, type CullRequest } from '@/state/libraryStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogIconTile, DialogStatRow } from '@/ui/primitives/dialogParts';
import { useDialogFocusRestore } from '@/ui/primitives/useDialogFocusRestore';

import { documentFlag, documentRating, orderCullDocuments } from './browserModel';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { useCullPreviewCache, useCullPreviewPrefetch, useCullPreviewWorkflow } from './useCullPreviewWorkflow';
import { CullPreviewPane } from './CullPreviewPane';
import { CullFilmstrip } from './CullFilmstrip';
import { useCullPaneZoom } from './useCullPaneZoom';
import { useCullArrivalHighlight } from './useCullArrivalHighlight';
import {
  CULL_COMPARE,
  CULL_COMPARE_CHALLENGER,
  CULL_COMPARE_HINT,
  CULL_COMPARE_NEXT,
  CULL_FLAG_GROUP,
  CULL_NAVIGATE_GROUP,
  CULL_NEXT_PHOTO,
  CULL_PREVIOUS_PHOTO,
  CULL_RATE_GROUP,
  CULL_CLOSE_BLOCKED,
  CULL_COMPARE_PIN,
  CULL_COMPARE_PREVIOUS,
  CULL_COMPARE_REFERENCE,
  CULL_DONE_LABEL,
  CULL_LOCK_ZOOM,
  CULL_LOCK_ZOOM_HINT,
  CULL_REENTER_LABEL,
  cullCompleteHeading,
  cullCompleteStatus,
  cullCurrentPhotoStatus,
  cullFocusPhoto,
  cullTally,
  cullTallySummary,
} from './cullModeCopy';
import {
  CULL_PERSISTENCE_CLOSE_NOW_EXPLANATION,
  CULL_PERSISTENCE_CLOSE_NOW_LABEL,
  CULL_PERSISTENCE_CONTINUE_LABEL,
  cullPersistenceCloseNowDrops,
  cullPersistenceCloseNowLabel,
  cullPersistenceClosingAfterSave,
  cullPersistenceContinueLabel,
  cullPersistenceFailure,
  cullPersistenceRetryLabel,
  cullPersistenceSaving,
  cullPersistenceWaitingLost,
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

/** The neighbouring photo, or in Compare the next candidate. Null past either end. */
function neighbouringSelection(selection: CullSelection, delta: number, documents: readonly LibraryDocumentRef[]): CullSelection | null {
  const { comparison, challengerIndex, focusedIndex } = resolveCullSelection(selection, documents);
  let index = (comparison ? challengerIndex : focusedIndex) + delta;
  if (comparison && documents[index]?.id === comparison.referenceId) index += delta;
  const next = documents[index];
  if (!next) return null;
  return comparison ? { ...selection, comparison: { ...comparison, challengerId: next.id } } : { index, comparison: null };
}

function comparisonToggled(selection: CullSelection, documents: readonly LibraryDocumentRef[]): CullSelection {
  const { comparison, focusedIndex: index } = resolveCullSelection(selection, documents);
  const current = documents[index];
  const next = documents[index + 1] ?? documents[index - 1];
  if (comparison) return { index, comparison: null };
  return current && next ? { index, comparison: { referenceId: current.id, challengerId: next.id, side: 'reference' } } : selection;
}

type CullQueueableAction = Exclude<CullAction, { type: 'consume' | 'close' }>;

/** A selection, the photo it focuses and the photos as they were, so it can be found again after some have left the set. */
type CullPlace = { readonly selection: CullSelection; readonly photoId: string; readonly documents: readonly LibraryDocumentRef[] };

/**
 * A key pressed while an earlier one is still being saved. It belongs to the photo the person had reached by then, not
 * to whichever photo is on screen when its turn comes. `at` is null for a press made after the last photo was marked.
 */
type QueuedCullAction = {
  readonly request: CullRequest;
  readonly action: CullQueueableAction;
  readonly at: CullPlace | null;
};

function cullPlace(selection: CullSelection | null, documents: readonly LibraryDocumentRef[]): CullPlace | null {
  const photo = selection && documents[resolveCullSelection(selection, documents).focusedIndex];
  return photo ? { selection, photoId: photo.id, documents } : null;
}

/** The selection that focuses the place's photo now or, if it has left, the next one that has not. Null when none follows. */
function selectionAt(place: CullPlace | null, documents: readonly LibraryDocumentRef[]): CullSelection | null {
  if (!place || place.documents === documents) return place?.selection ?? null;
  const indexes = new Map(documents.map(({ id }, index) => [id, index]));
  const following = place.documents.slice(place.documents.findIndex(({ id }) => id === place.photoId)).find(({ id }) => indexes.has(id));
  if (!following) return null;
  const index = indexes.get(following.id)!;
  return resolveCullSelection(place.selection, documents).focusedIndex === index ? place.selection : { index, comparison: null };
}

/** Marks that can still be lost: moves and zooms save nothing, and presses after the last photo are ignored. */
const countWaitingMarks = (queue: readonly QueuedCullAction[]) =>
  queue.filter(({ action, at }) => at !== null && !['navigate', 'zoom', 'compare', 'lock-zoom'].includes(action.type)).length;

const CULL_INTERACTIVE_SELECTOR = 'button, a[href], input, select, textarea, summary, [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"]';
const OPEN_MODAL_SELECTOR = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-gimpshop-focus-layer="true"][data-state="open"]';
const CULL_DESKTOP_QUERY = '(min-width: 1024px)';
const CULL_SHORTCUTS_LABEL = 'Keyboard shortcuts';
const CULL_SHORTCUTS_TIP = 'Keyboard shortcuts (?)';
const CULL_CLOSE_TIP = 'Close (Esc)';
const CULL_ICON_BUTTON_CLASS =
  'hover:bg-control-fill-hover aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10';
const CULL_TOGGLE_ACTIVE_CLASS =
  'bg-accent-surface-strong text-accent hover:bg-accent-surface-strong hover:text-accent';

function cullShortcutRows(comparison: boolean, desktop: boolean): readonly (readonly [string, string])[] {
  if (comparison) {
    return [
      ['← →', 'Browse candidates'],
      ['1–5', 'Rate focused photo'],
      ['0', 'Clear rating'],
      ['P', 'Pick focused photo'],
      ['X', 'Reject focused photo'],
      ['U', 'Clear flag'],
      ['Z', 'Toggle 100% zoom'],
      ['C', 'Exit compare'],
      ['L', 'Lock zoom while browsing'],
      ['?', CULL_SHORTCUTS_LABEL],
      ['Esc', 'Close cull mode'],
    ];
  }
  return [
    ['← →', 'Previous or next photo'],
    ['Space', 'Next photo'],
    ['1–5', 'Rate & next'],
    ['0', 'Clear rating'],
    ['P', 'Pick & next'],
    ['X', 'Reject & next'],
    ['U', 'Clear flag'],
    ['Z', 'Toggle 100% zoom'],
    ...(desktop
      ? ([
        ['C', 'Compare side by side'],
        ['L', 'Lock zoom while browsing'],
      ] as const)
      : []),
    ['?', CULL_SHORTCUTS_LABEL],
    ['Esc', 'Close cull mode'],
  ];
}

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
  return Array.from(document.querySelectorAll<HTMLElement>(OPEN_MODAL_SELECTOR)).some(
    (modal) => modal !== root && modal.getAttribute('data-cull-key-legend') !== 'true',
  );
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
  const continueWithoutSavingRef = useRef<HTMLButtonElement>(null);
  const retrySaveRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const shortcutsTriggerRef = useRef<HTMLButtonElement>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutsTipQuiet, setShortcutsTipQuiet] = useState(false);
  const hasDocuments = count > 0;
  useDialogFocusRestore(hasDocuments);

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
  /** Escape was pressed while marks were being saved: Cull closes once the last waiting one is saved. */
  const closingRef = useRef(false);
  const focusQueuedFailureRef = useRef(false);
  const actionQueueRef = useRef<QueuedCullAction[]>([]);
  /** Where the presses so far leave the person, ahead of the screen while saves run. Null is past the last photo; undefined is the photo on screen. */
  const reachedRef = useRef<CullPlace | null | undefined>(undefined);
  const selectionCommitRef = useRef<CullCommit | null>(null);
  const [zoomCommit, setZoomCommit] = useState<object | null>(null);
  const [, setQueueRevision] = useState(0);

  const [persistenceFailure, setPersistenceFailure] = useState<CullPersistenceMutation | null>(null);
  const [persistencePending, setPersistencePending] = useState<CullPersistenceMutation | null>(null);
  const [closing, setClosing] = useState(false);
  const [completedDocumentId, setCompletedDocumentId] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveStatusGeneration, setLiveStatusGeneration] = useState(0);
  const announcedDocumentIdRef = useRef<string | null>(current?.id ?? null);

  const rating = current ? documentRating(current) : null;
  const flag = current ? documentFlag(current) : null;
  const isComplete = completedDocumentId === current?.id;
  const currentPending = persistencePending?.request === cullRequest ? persistencePending : null;
  const hasQueuedActions = actionQueueRef.current.length > 0;
  const waitingMarks = countWaitingMarks(actionQueueRef.current);
  const interactionBlocked = persistencePending !== null || hasQueuedActions || persistenceFailure !== null || isComplete;

  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  /** Empties the queue, except for `kept`, when its presses can no longer reach their photos, and says how many marks that loses. */
  const dropWaiting = useCallback((failed: CullPersistenceMutation | null = null, kept: QueuedCullAction[] = []) => {
    const lost = countWaitingMarks(actionQueueRef.current) - countWaitingMarks(kept);
    actionQueueRef.current = kept;
    const message = [
      ...(failed ? [cullPersistenceFailure(failed.action, failed.documentTitle)] : []),
      ...(lost > 0 ? [cullPersistenceWaitingLost(lost)] : []),
    ].join(' ');
    if (message) actionsRef.current?.showToast(message, 'error');
  }, []);

  const closeAfterSaves = useCallback((wanted: boolean) => {
    closingRef.current = wanted;
    setClosing(wanted);
  }, []);

  // A close waits for the running write and every press queued behind it; a failed write keeps the
  // Retry/Continue choice, while Close Now is the explicit way to leave early.
  const onClose = useCallback(() => {
    if (persistenceFailureRef.current && count > 0) {
      continueWithoutSavingRef.current?.focus();
      return;
    }
    const pending = pendingMutationRef.current;
    if (count > 0 && (actionQueueRef.current.length > 0 || (
      pending
      && pending.mutation.request === cullRequestRef.current
      && pending.mutation.documentId === currentIdRef.current
      && pending.selectionEpoch === selectionEpochRef.current
    ))) {
      closeAfterSaves(true);
      return;
    }
    closeCull();
  }, [closeAfterSaves, closeCull, count]);

  const closeNow = useCallback(() => {
    actionQueueRef.current = [];
    const pending = pendingMutationRef.current;
    if (!pending || pending.mutation.request !== cullRequestRef.current) {
      onClose();
      return;
    }
    closeAfterSaves(false);
    closeCull();
  }, [closeAfterSaves, closeCull, onClose]);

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
      dropWaiting(persistenceFailureRef.current);
      persistenceFailureRef.current = null;
      selectionCommitRef.current = null;
      closingRef.current = false;
      focusQueuedFailureRef.current = false;
    };
  }, [dropWaiting]);

  useEffect(() => {
    // A new overlay request owns a different selection and cannot retry the
    // previous request's failed write or drain its queued keys.
    dropWaiting(persistenceFailureRef.current);
    reachedRef.current = undefined;
    selectionCommitRef.current = null;
    persistenceFailureRef.current = null;
    setPersistenceFailure(null);
    closeAfterSaves(false);
    focusQueuedFailureRef.current = false;
    setShortcutsOpen(false);
  }, [closeAfterSaves, cullRequest, dropWaiting]);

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
    const next = neighbouringSelection(selection, delta, documentsRef.current);
    if (next) commitSelection(next);
  }, [commitSelection, completedDocumentId, selection]);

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
    const next = comparisonToggled(selection, documentsRef.current);
    if (next !== selection) commitSelection(next);
  }, [commitSelection, current, desktop, selection]);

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
    if (mutation.advance && reachedRef.current === undefined) {
      const index = documentsRef.current.findIndex(({ id }) => id === mutation.documentId);
      reachedRef.current = cullPlace(neighbouringSelection({ index, comparison: null }, 1, documentsRef.current), documentsRef.current);
    }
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
      if (closingRef.current && currentMutation && actionQueueRef.current.length === 0) {
        closeAfterSaves(false);
        closeCull();
        return;
      }
      if (mutation.advance && currentMutation) {
        if (documentsRef.current.at(-1)?.id !== mutation.documentId) {
          navigate(1, true);
        } else if (!actionQueueRef.current[0]?.at) {
          // Marks still waiting here mean the photos after this one have left the set since; those marks go first.
          actionQueueRef.current = [];
          selectionCommitRef.current = { completion: mutation.documentId };
          setCompletedDocumentId(mutation.documentId);
          setLiveStatus(cullCompleteStatus(mutation.documentTitle));
          setLiveStatusGeneration((generation) => generation + 1);
        }
      }
    } catch {
      // The waiting presses are kept: they go on once the person retries or skips this photo.
      if (
        mountedRef.current
        && cullRequestRef.current === request
        && useLibraryStore.getState().cullRequest === request
        && currentIdRef.current === mutation.documentId
        && selectionEpochRef.current === selectionEpoch
      ) {
        focusQueuedFailureRef.current = closingRef.current;
        closeAfterSaves(false);
        persistenceFailureRef.current = mutation;
        setPersistenceFailure(mutation);
      } else {
        actionsRef.current?.showToast(cullPersistenceFailure(mutation.action, mutation.documentTitle), 'error');
      }
    } finally {
      if (pendingMutationRef.current?.mutation === mutation) pendingMutationRef.current = null;
      persistencePendingRef.current = false;
      if (mountedRef.current) {
        setPersistencePending(null);
        if (actionQueueRef.current.length > 0) {
          setQueueRevision((revision) => revision + 1);
        }
      }
    }
  }, [closeAfterSaves, closeCull, navigate, setDocumentFlag, setDocumentRating]);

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

  const executeKeyboardAction = useCallback((action: CullQueueableAction) => {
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

  const queueAction = (request: CullRequest, action: CullQueueableAction) => {
    const commit = selectionCommitRef.current;
    let from: CullSelection | null = selection;
    if (reachedRef.current !== undefined) from = selectionAt(reachedRef.current, documents);
    else if (commit && 'selection' in commit) from = commit.selection;
    else if (commit && 'completion' in commit) from = null;
    let after = from;
    if (from && action.type === 'navigate') after = neighbouringSelection(from, action.delta, documents) ?? from;
    else if (from && action.type === 'compare') after = desktop ? comparisonToggled(from, documents) : from;
    else if (from && cullActionAdvances(action, resolveCullSelection(from, documents).comparison !== null)) after = neighbouringSelection(from, 1, documents);
    reachedRef.current = cullPlace(after, documents);
    actionQueueRef.current.push({ request, action, at: cullPlace(from, documents) });
    setQueueRevision((revision) => revision + 1);
  };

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
      } else if ('completion' in destination) {
        if (destination.completion !== completedDocumentId) return;
      } else if (destination.zoom !== zoomCommit) {
        return;
      }
      selectionCommitRef.current = null;
    }
    if (selection.comparison && (!desktop || !comparison)) {
      commitSelection({ index: safeIndex, comparison: null });
      return;
    }
    const reachable = actionQueueRef.current.filter(({ at, request }) =>
      at === null || request !== cullRequest || documents.some(({ id }) => id === at.photoId));
    if (reachable.length < actionQueueRef.current.length) {
      dropWaiting(null, reachable);
      setQueueRevision((revision) => revision + 1);
    }
    if (persistencePendingRef.current || persistenceFailureRef.current !== null) return;
    if (completedDocumentId !== null || actionQueueRef.current[0]?.at === null) dropWaiting();
    if (actionQueueRef.current.length === 0) {
      reachedRef.current = undefined;
      // The last waiting press was a move or a zoom, or its photo has left the project.
      if (closingRef.current) {
        closeAfterSaves(false);
        closeCull();
      }
      return;
    }
    const next = actionQueueRef.current[0]!;
    if (next.request !== cullRequestRef.current || useLibraryStore.getState().cullRequest !== next.request) {
      dropWaiting();
      return;
    }
    const own = next.at?.photoId === current?.id ? null : selectionAt(next.at, documents);
    if (own) {
      commitSelection(own);
      return;
    }
    actionQueueRef.current.shift();
    executeKeyboardAction(next.action);
    // Always redraw: a move that goes nowhere changes nothing by itself, and where the person stands would go stale.
    if (!persistencePendingRef.current) {
      setQueueRevision((revision) => revision + 1);
    }
  });

  // The listener reads the latest render through refs updated at commit. Re-binding it in a passive effect left a
  // window after a save advanced to the next photo where a fast key still ran the previous render's action and wrote
  // its rating or flag to the photo just left.
  const keyHandlersRef = useRef({ executeKeyboardAction, isComplete, onClose, queueAction, shortcutsOpen });
  useLayoutEffect(() => {
    keyHandlersRef.current = { executeKeyboardAction, isComplete, onClose, queueAction, shortcutsOpen };
  });

  // --- Scoped keyboard listener (mounted lifetime only) ---
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { executeKeyboardAction, isComplete, onClose, queueAction, shortcutsOpen } = keyHandlersRef.current;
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
      if (event.key === '?') {
        if (hasOpenModalAboveCull(rootRef.current)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) {
          if (shortcutsOpen) {
            // Controlled close bypasses Popover.Root's onOpenChange; quiet the tooltip
            // before Radix FocusScope returns focus to shortcutsTriggerRef.
            setShortcutsTipQuiet(true);
            setShortcutsOpen(false);
          } else {
            setShortcutsOpen(true);
          }
        }
        return;
      }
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

      if (action.type === 'close') {
        if (shortcutsOpen) {
          setShortcutsTipQuiet(true);
          setShortcutsOpen(false);
          shortcutsTriggerRef.current?.focus();
          return;
        }
        onClose();
        return;
      }

      if (isComplete) {
        return;
      }

      if (action.type === 'consume') {
        // Digits 6–9: already prevented / stopped above; swallow so the global
        // keymap can't set background layer opacity mid-cull. No state change.
        return;
      }
      if (persistenceFailureRef.current !== null || closingRef.current) {
        return;
      }
      const request = cullRequestRef.current;
      if (!request) {
        return;
      }
      if (selectionCommitRef.current || persistencePendingRef.current || actionQueueRef.current.length > 0) {
        queueAction(request, action);
        return;
      }
      executeKeyboardAction(action);
    };
    // Capture phase so the overlay wins the key before the hub's window-level Esc
    // handler (which would otherwise pop back to the grid instead of closing us).
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Keep the overlay's shortcuts available on entry without taking focus when the set changes.
  useEffect(() => {
    if (hasDocuments) rootRef.current?.focus();
  }, [hasDocuments]);

  useEffect(() => { if (!hasDocuments) onClose(); }, [hasDocuments, onClose]);

  // A removed, focused thumbnail leaves the active overlay without a keyboard target.
  useEffect(() => {
    const root = rootRef.current;
    if (root && root.ownerDocument.activeElement === root.ownerDocument.body && !hasOpenModalAboveCull(root)) root.focus();
  }, [count]);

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

  // The band's tally reads the photos in view as they are now, so the last
  // write is already counted when the band appears.
  const completeCounts = useMemo(
    () => (isComplete ? cullTally(documents.map(documentFlag)) : null),
    [documents, isComplete],
  );
  const completeTally = completeCounts ? cullTallySummary(completeCounts) : '';

  // Done is the next step once every photo is sorted, so it takes focus.
  useLayoutEffect(() => {
    if (isComplete) doneRef.current?.focus();
  }, [isComplete]);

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
    const onNonTabbableInterior = activeElement !== null && root.contains(activeElement) && !focusables.includes(activeElement);
    if (event.shiftKey && (activeElement === first || onNonTabbableInterior)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (activeElement === last || (onNonTabbableInterior && activeElement !== root))) {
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

  const shortcutRows = cullShortcutRows(comparison !== null, desktop);
  const renderPane = (side: CullSide, photo: LibraryDocumentRef) => {
    const isReference = side === 'reference';
    const sideLabel = isReference ? CULL_COMPARE_REFERENCE : CULL_COMPARE_CHALLENGER;
    const focused = comparison === null || comparison.side === side;
    const focusLabel = cullFocusPhoto(sideLabel, photo.title);
    const zoom = isReference ? referenceZoom : challengerZoom;
    const heading = comparison ? (
      <div className="flex min-w-0 items-center gap-1.5 rounded bg-elevated px-1 py-0.5">
        <button
          aria-disabled={interactionBlocked}
          aria-label={focusLabel}
          aria-pressed={focused}
          className="focus-ring flex h-7 min-w-0 flex-1 items-center gap-2 rounded px-2 text-left text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover aria-pressed:text-primary"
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
            className="btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[11px] font-medium text-secondary hover:bg-button-fill hover:text-primary"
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
      className="focus-ring focus-ring-overlay absolute inset-0 z-40 flex flex-col bg-app"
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
      {/* Quiet header: project + counter + title, rating stars, flag pair, icon controls, plain Close */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-hairline bg-panel px-2 py-2 sm:h-12 sm:flex-nowrap sm:px-4 sm:py-0">
        <div className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden max-[479px]:order-1">
          {project ? (
            <span
              className="min-w-0 max-w-[9rem] shrink truncate text-[12px] font-medium text-secondary sm:max-w-[13rem]"
              title={project.name}
            >
              {project.name}
            </span>
          ) : null}
          <span className="numeric shrink-0 text-[12px] tabular-nums text-muted" data-cull-counter="true">
            {counterLabel}
          </span>
          <span
            className="min-w-0 flex-1 truncate text-[13px] font-semibold text-primary sm:min-w-[8rem]"
            data-cull-photo-title="true"
            title={current.title}
          >
            {current.title}
          </span>
          <span className="sr-only" data-cull-readout="true">
            {ratingFlagReadout}
          </span>
        </div>
        <span aria-atomic="true" className="sr-only" data-cull-current-status="true" data-cull-status-generation={liveStatusGeneration.toString()} role="status">{liveStatus}</span>

        <div aria-busy={persistencePending ? true : undefined} className="flex shrink-0 items-center gap-0.5 max-[479px]:order-3 max-[479px]:w-full max-[479px]:justify-center" role="group" aria-label={CULL_RATE_GROUP} data-cull-rating="true">
          {[1, 2, 3, 4, 5].map((star) => {
            const filled = rating !== null && star <= rating;
            const starTip = `${star === 1 ? '1 star' : `${star.toString()} stars`} (${star.toString()})`;
            return (
              <Tooltip content={starTip} key={star} side="bottom">
                <button
                  aria-disabled={interactionBlocked}
                  aria-label={`Rate ${star === 1 ? '1 star' : `${star.toString()} stars`}`}
                  aria-pressed={filled}
                  className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-warn active:scale-95 aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                  data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
                  data-cull-rating-star={star.toString()}
                  // Clicking the current rating clears it (matches the tile control);
                  // clicking a different star sets it. Clicks never auto-advance —
                  // only the keyboard cull keys do — so the user can keep adjusting.
                  onClick={() => { if (!selectionBlocked()) applyRating(rating === star ? null : star, false); }}
                  type="button"
                >
                  <Star aria-hidden="true" className={'h-4 w-4 ' + (filled ? 'fill-warn text-warn' : '')} />
                </button>
              </Tooltip>
            );
          })}
        </div>

        <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-hairline sm:block" />

        <div aria-busy={persistencePending ? true : undefined} className="flex shrink-0 items-center gap-0.5 rounded bg-control-fill p-0.5 max-[479px]:order-4" role="group" aria-label={CULL_FLAG_GROUP} data-cull-flag="true">
          <Tooltip content="Flag as pick (P)" side="bottom">
            <button
              aria-disabled={interactionBlocked}
              aria-label="Flag as pick"
              aria-pressed={flag === 'pick'}
              className={
                'focus-ring inline-flex h-6 min-w-7 items-center gap-1 rounded px-2 text-[12px] font-medium transition-colors duration-150 ease-pro active:scale-[.98] aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:min-w-10 ' +
                (flag === 'pick'
                  ? 'bg-accent-surface-strong text-primary'
                  : 'text-secondary hover:bg-control-fill-hover hover:text-primary')
              }
              data-cull-flag-pick="true"
              data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
              onClick={() => { if (!selectionBlocked()) applyFlag(flag === 'pick' ? null : 'pick', false); }}
              type="button"
            >
              <Flag aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'pick' ? 'fill-accent text-accent' : '')} />
              Pick
            </button>
          </Tooltip>
          <Tooltip content="Flag as reject (X)" side="bottom">
            <button
              aria-disabled={interactionBlocked}
              aria-label="Flag as reject"
              aria-pressed={flag === 'reject'}
              className={
                'focus-ring inline-flex h-6 min-w-7 items-center gap-1 rounded px-2 text-[12px] font-medium transition-colors duration-150 ease-pro active:scale-[.98] aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:min-w-10 ' +
                (flag === 'reject'
                  ? 'bg-danger-surface-strong text-primary'
                  : 'text-secondary hover:bg-control-fill-hover hover:text-primary')
              }
              data-cull-flag-reject="true"
              data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
              onClick={() => { if (!selectionBlocked()) applyFlag(flag === 'reject' ? null : 'reject', false); }}
              type="button"
            >
              <Flag aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'reject' ? 'fill-danger text-danger' : '')} />
              Reject
            </button>
          </Tooltip>
        </div>

        <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-hairline sm:block" />

        <div aria-busy={persistencePending ? true : undefined} className="flex shrink-0 items-center gap-0.5 max-[479px]:order-4" aria-label={CULL_NAVIGATE_GROUP} role="group">
          <Tooltip content={`${comparison ? CULL_COMPARE_PREVIOUS : CULL_PREVIOUS_PHOTO} (←)`} side="bottom">
            <IconButton
              aria-disabled={interactionBlocked}
              aria-keyshortcuts="ArrowLeft"
              className={CULL_ICON_BUTTON_CLASS}
              data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
              label={comparison ? CULL_COMPARE_PREVIOUS : CULL_PREVIOUS_PHOTO}
              onClick={() => { if (!selectionBlocked()) navigate(-1); }}
              size="sm"
              title={`${comparison ? CULL_COMPARE_PREVIOUS : CULL_PREVIOUS_PHOTO} (←)`}
            >
              <ChevronLeft aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Tooltip>
          <Tooltip content={`${comparison ? CULL_COMPARE_NEXT : CULL_NEXT_PHOTO} (→)`} side="bottom">
            <IconButton
              aria-disabled={interactionBlocked}
              aria-keyshortcuts="ArrowRight"
              className={CULL_ICON_BUTTON_CLASS}
              data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
              label={comparison ? CULL_COMPARE_NEXT : CULL_NEXT_PHOTO}
              onClick={() => { if (!selectionBlocked()) navigate(1); }}
              size="sm"
              title={`${comparison ? CULL_COMPARE_NEXT : CULL_NEXT_PHOTO} (→)`}
            >
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Tooltip>
        </div>

        {desktop ? (
          <div className="flex shrink-0 items-center gap-0.5">
            {count > 1 ? (
              <Tooltip content={CULL_COMPARE_HINT} side="bottom">
                <IconButton
                  active={comparison !== null}
                  activeMarkOutside
                  aria-disabled={interactionBlocked}
                  aria-keyshortcuts="C"
                  className={`${CULL_ICON_BUTTON_CLASS} ${comparison !== null ? CULL_TOGGLE_ACTIVE_CLASS : ''}`}
                  data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
                  label={CULL_COMPARE}
                  onClick={() => { if (!selectionBlocked()) toggleCompare(); }}
                  size="sm"
                >
                  <Columns2 aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </Tooltip>
            ) : null}

            <Tooltip content={CULL_LOCK_ZOOM_HINT} side="bottom">
              <IconButton
                active={zoomLocked}
                activeMarkOutside
                aria-disabled={interactionBlocked}
                aria-keyshortcuts="L"
                className={`${CULL_ICON_BUTTON_CLASS} ${zoomLocked ? CULL_TOGGLE_ACTIVE_CLASS : ''}`}
                data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
                label={CULL_LOCK_ZOOM}
                onClick={() => { if (!selectionBlocked()) toggleZoomLock(); }}
                size="sm"
              >
                <Lock aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Tooltip>
          </div>
        ) : null}

        <Popover.Root
          onOpenChange={(next) => {
            if (!next) setShortcutsTipQuiet(true);
            setShortcutsOpen(next);
          }}
          open={shortcutsOpen}
        >
          <Tooltip content={CULL_SHORTCUTS_TIP} open={shortcutsOpen || shortcutsTipQuiet ? false : undefined} side="bottom">
            <Popover.Trigger asChild>
              {/* Outer Tooltip forces data-state="closed" through Popover.Trigger while open;
                  pass data-state from shortcutsOpen so data-[state=open]:* reflects the popover. */}
              <IconButton
                aria-keyshortcuts="?"
                className="hover:bg-control-fill-hover aria-expanded:bg-control-fill-hover aria-expanded:text-primary data-[state=open]:bg-control-fill-hover data-[state=open]:text-primary [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                data-cull-shortcuts-trigger="true"
                data-state={shortcutsOpen ? 'open' : 'closed'}
                label={CULL_SHORTCUTS_LABEL}
                onBlur={() => setShortcutsTipQuiet(false)}
                onPointerEnter={() => setShortcutsTipQuiet(false)}
                ref={shortcutsTriggerRef}
                size="sm"
              >
                <Keyboard aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Popover.Trigger>
          </Tooltip>
          <Popover.Portal container={rootRef.current ?? undefined}>
            <Popover.Content
              align="end"
              aria-label={CULL_SHORTCUTS_LABEL}
              className="z-50 w-[min(300px,calc(100vw-24px))] rounded-floating bg-elevated p-3.5 text-primary [box-shadow:var(--shadow-dialog)] focus:outline-none data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
              data-cull-key-legend="true"
              onPointerDown={(event) => event.stopPropagation()}
              sideOffset={8}
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className={DIALOG_SECTION_LABEL_CLASS}>{CULL_SHORTCUTS_LABEL}</span>
                {comparison ? (
                  <span className="rounded-full bg-accent-surface px-2 py-0.5 text-[11px] font-medium text-primary">
                    {CULL_COMPARE}
                  </span>
                ) : null}
              </div>
              <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
                {shortcutRows.map(([key, action]) => (
                  <div className="contents" key={key}>
                    <dt>
                      <kbd className="inline-flex min-w-6 justify-center rounded bg-control-fill px-1.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-primary shadow-[inset_0_0_0_1px_var(--hairline)]">
                        {key}
                      </kbd>
                    </dt>
                    <dd className="text-[12px] text-secondary">{action}</dd>
                  </div>
                ))}
              </dl>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-hairline sm:block" />

        <Tooltip content={persistenceFailure !== null ? CULL_CLOSE_BLOCKED : CULL_CLOSE_TIP} side="bottom">
          {/* Omit aria-describedby when no save failed: an explicit undefined prop
              overwrites Tooltip's aria-describedby during Radix Slot prop merging. */}
          <IconButton
            {...(persistenceFailure !== null ? { 'aria-describedby': 'cull-close-blocked' } : {})}
            aria-disabled={persistenceFailure !== null}
            className="hover:bg-control-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-60 max-[479px]:order-2 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
            data-cull-close="true"
            label="Close cull mode"
            onClick={onClose}
            size="sm"
            title={persistenceFailure !== null ? CULL_CLOSE_BLOCKED : undefined}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </Tooltip>
        {persistenceFailure !== null ? <span className="sr-only" id="cull-close-blocked">{CULL_CLOSE_BLOCKED}</span> : null}
      </header>

      {/* Secondary bar: save recovery or active save status only (shortcuts live in the header popover).
          Keeping save feedback out of the primary header prevents long filenames from
          compressing and overlapping the photo title, rating stars, and flag buttons. */}
      {persistenceFailure ? (
        <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b border-hairline bg-danger-surface px-3 py-1.5 sm:px-4" data-cull-persistence-error="true" role="alert">
          <span className="min-w-0 flex-1 break-words text-[12px] leading-4 text-primary">{cullPersistenceFailure(persistenceFailure.action, persistenceFailure.documentTitle)}</span>
          <button
            aria-label={cullPersistenceContinueLabel(persistenceFailure.action, persistenceFailure.documentTitle)}
            className="btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center rounded px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-10"
            data-cull-persistence-continue="true"
            onClick={continueWithoutSaving}
            ref={continueWithoutSavingRef}
            type="button"
          >
            {CULL_PERSISTENCE_CONTINUE_LABEL}
          </button>
          <button
            aria-label={cullPersistenceRetryLabel(persistenceFailure.action, persistenceFailure.documentTitle)}
            className="btn btn-solid btn-danger focus-ring mo-press inline-flex h-7 shrink-0 items-center rounded bg-danger-action px-2.5 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10"
            onClick={() => void persistMutation(persistenceFailure)}
            ref={retrySaveRef}
            type="button"
          >
            Retry
          </button>
        </div>
      ) : currentPending ? (
        <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-hairline bg-elevated px-3 py-1.5 sm:flex-nowrap sm:px-4" data-cull-persistence-saving="true">
          <span
            aria-live={closing ? 'polite' : 'off'}
            className="min-w-0 shrink break-words text-[12px] leading-4 text-secondary"
            role={closing ? 'status' : undefined}
          >
            {closing
              ? cullPersistenceClosingAfterSave(currentPending.action, currentPending.documentTitle)
              : cullPersistenceSaving(currentPending.action, currentPending.documentTitle)}
          </span>
          <button
            aria-label={cullPersistenceCloseNowLabel(currentPending.action, currentPending.documentTitle)}
            className="btn btn-quiet focus-ring mo-press inline-flex h-7 shrink-0 items-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            data-cull-close-now="true"
            onClick={closeNow}
            type="button"
          >
            {CULL_PERSISTENCE_CLOSE_NOW_LABEL}
          </button>
          <span className={`${waitingMarks > 0 ? 'max-w-full shrink-0 break-words' : 'min-w-0 break-words'} text-[11px] leading-4 text-muted`}>
            {waitingMarks > 0 ? cullPersistenceCloseNowDrops(waitingMarks) : CULL_PERSISTENCE_CLOSE_NOW_EXPLANATION}
          </span>
        </div>
      ) : null}

      <div className={`flex min-h-0 flex-1 gap-3 overflow-hidden bg-canvas ${comparison ? 'p-3' : 'p-6'}`} data-cull-preview="true">
        {reference ? renderPane('reference', reference) : null}
        {challenger ? renderPane('challenger', challenger) : null}
      </div>

      {isComplete && completeCounts ? (
        <section className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-t border-hairline bg-elevated px-4 py-3" data-cull-complete="true">
          <div className="flex min-w-0 items-center gap-3">
            <DialogIconTile icon={Check} tone="success" />
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold leading-5 text-primary">{cullCompleteHeading(count, completeCounts)}</h2>
              {completeTally ? <p className="sr-only" data-cull-complete-tally="true">{completeTally}</p> : null}
            </div>
          </div>
          <div className="min-w-[240px] flex-1 max-w-[360px]">
            <DialogStatRow
              label="Cull summary"
              stats={[
                { label: 'Picked', value: completeCounts.picks.toString() },
                { label: 'Rejected', value: completeCounts.rejects.toString() },
                { label: 'Unflagged', value: completeCounts.unflagged.toString() },
              ]}
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button className={DIALOG_CANCEL_BUTTON_CLASS} data-cull-reenter="true" onClick={reenterFinalPhoto} type="button">
              {CULL_REENTER_LABEL}
            </button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-cull-done="true" onClick={onClose} ref={doneRef} type="button">
              {CULL_DONE_LABEL}
            </button>
          </div>
        </section>
      ) : null}

      <CullFilmstrip
        documents={documents}
        currentIndex={safeIndex}
        interactionBlocked={interactionBlocked}
        persistencePending={persistencePending !== null}
        selectIndex={selectIndex}
      />
    </div>
  );
}

export default CullMode;
