import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronLeft, ChevronRight, Columns2, Info, Pin, Star, X } from 'lucide-react';
import { Keyboard } from '@/ui/icons/moreIcons';

import { countNoun } from '@/lib/shell/copyFormat';
import { cullActionAdvances, cullKeyAction, cullShortcutRows, type CullAction } from '@/lib/shell/cullKeys';
import { isTextEntryTarget } from '@/lib/shell/keymap';
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import type { ReviewMarkReceipt } from '@/lib/library/projectReviewMarks';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore, type CullExitAction, type CullRequest } from '@/state/libraryStore';
import { inProjectTurn } from '@/state/projectUndoStack';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { IconButton } from '@/ui/primitives/IconButton';
import { Select } from '@/ui/primitives/Select';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { trapModalTabKey } from '@/ui/primitives/modalFocusTrap';
import { useDialogFocusRestore } from '@/ui/primitives/useDialogFocusRestore';

import { documentFlag, documentRating, orderCullDocuments } from './browserModel';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { useCullPreviewCache, useCullPreviewPrefetch, useCullPreviewWorkflow } from './useCullPreviewWorkflow';
import { CullPreviewPane } from './CullPreviewPane';
import { CullRejectOthersButton, undoCullBatchReject } from './CullRejectOthersButton';
import { CullFilmstrip } from './CullFilmstrip';
import { applyCullZoomPosition, readCullZoomPosition } from './CullPreviewCanvas';
import { useCullPaneZoom } from './useCullPaneZoom';
import { useCullArrivalHighlight } from './useCullArrivalHighlight';
import { undoProjectGridChange } from './projectGridUndo';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import {
  CULL_COMPARE,
  CULL_COMPARE_CHALLENGER,
  CULL_COMPARE_HINT,
  CULL_COMPARE_NEXT,
  CULL_FLAG_GROUP,
  CULL_INFO,
  CULL_INFO_HINT,
  CULL_NEXT_PHOTO,
  CULL_PREVIOUS_PHOTO,
  CULL_RATE_GROUP,
  CULL_CLOSE_BLOCKED,
  CULL_COMPARE_PIN,
  CULL_COMPARE_PIN_HINT,
  CULL_COMPARE_PREVIOUS,
  CULL_COMPARE_REFERENCE,
  CULL_COMPLETE_BACK_HINT,
  CULL_DONE_LABEL,
  CULL_GO_TO_UNFLAGGED_LABEL,
  CULL_LOCK_ZOOM,
  CULL_LOCK_ZOOM_HINT,
  CULL_SHOW_HINT,
  CULL_SHOW_LABEL,
  CULL_SHOW_OPTIONS,
  CULL_SHOW_PICKS_LABEL,
  CULL_SHOW_REJECTS_LABEL,
  CULL_SAVING_INLINE_LABEL,
  CULL_NONE_UNFLAGGED_STATUS,
  cullCompleteHeading,
  cullCompleteStatus,
  cullCurrentPhotoStatus,
  cullShows,
  cullFocusPhoto,
  cullResumedNote,
  cullTally,
  cullCounterLabel,
  cullTallySummary,
  cullUndoFailed,
  cullUndoStatus,
  type CullShow,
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
import { Spot } from '@/ui/primitives/Spot';

// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Selection and optimistic mark model — Pure selection reconciliation, optimistic mark overlay, and shortcut rows.
//   2. Cull overlay state and write queue  — Background durable persistence, session-scoped Undo, and close durability.
//   3. Cull overlay layout and controls    — Header, non-shifting save indicators, preview panes, completion band, and filmstrip.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Selection and optimistic mark model ───────────────────────────────────

/** Stable empty ref list so an absent project never churns the preview effect. */
const EMPTY_DOCUMENTS: readonly LibraryDocumentRef[] = [];

/**
 * Stable empty id list for the request arms that capture no visible set (the
 * dormant `review` arm, and a closed overlay). `orderCullDocuments` reads it as
 * "walk every document", which is what those arms have always done.
 */
const EMPTY_DOCUMENT_IDS: readonly string[] = [];

/** Delay before showing the quiet header saving indicator; fast saves stay silent. */
const SLOW_SAVE_INDICATOR_MS = 250;
/** Debounce for persisting `cullPhotoId` to localStorage while stepping rapidly. */
const CULL_POSITION_PERSIST_DEBOUNCE_MS = 150;

type OptimisticMarkPatch = {
  rating?: number | null;
  flag?: 'pick' | 'reject' | null;
};

type CullMarkWriteEntry = {
  readonly kind: 'mark';
  readonly id: number;
  readonly request: CullRequest;
  readonly action: 'rating' | 'flag';
  readonly documentId: string;
  readonly documentTitle: string;
  readonly advance: boolean;
  readonly value: number | 'pick' | 'reject' | null;
  readonly previousValue: number | 'pick' | 'reject' | null;
  readonly sessionMark: SessionCullMark;
  cancelled: boolean;
};

type CullUndoWriteEntry = {
  readonly kind: 'undo';
  readonly id: number;
  readonly request: CullRequest;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly field: 'rating' | 'flag';
  readonly sessionMark: SessionCullMark;
};

type CullWriteEntry = CullMarkWriteEntry | CullUndoWriteEntry;

/** A single rating or flag mark made in this Cull session, eligible for session-only Cmd+Z Undo. */
type SessionCullMark = {
  readonly id: number;
  readonly request: CullRequest;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly field: 'rating' | 'flag';
  readonly before: number | 'pick' | 'reject' | null;
  readonly after: number | 'pick' | 'reject' | null;
  receipt: ReviewMarkReceipt | null;
  settled: boolean;
  failed: boolean;
  writeEntry: CullMarkWriteEntry;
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

/** Reconciles a selection when `documents` changes so focus stays on the same photo or advances to the next surviving one. */
function reconcileSelectionForDocuments(
  selection: CullSelection,
  focusedPhotoId: string | null,
  previousDocuments: readonly LibraryDocumentRef[],
  nextDocuments: readonly LibraryDocumentRef[],
): CullSelection {
  if (nextDocuments.length === 0) return { index: 0, comparison: null };
  if (selection.comparison) {
    const resolved = resolveCullSelection(selection, nextDocuments);
    if (resolved.comparison) return selection;
  }
  if (!focusedPhotoId) {
    return { index: Math.max(0, Math.min(selection.index, nextDocuments.length - 1)), comparison: null };
  }
  const direct = nextDocuments.findIndex(({ id }) => id === focusedPhotoId);
  if (direct >= 0) return { index: direct, comparison: null };
  const prevIndex = previousDocuments.findIndex(({ id }) => id === focusedPhotoId);
  if (prevIndex >= 0) {
    const present = new Map(nextDocuments.map(({ id }, idx) => [id, idx]));
    for (let i = prevIndex + 1; i < previousDocuments.length; i += 1) {
      const surviving = present.get(previousDocuments[i]!.id);
      if (surviving !== undefined) return { index: surviving, comparison: null };
    }
  }
  return { index: Math.max(0, Math.min(selection.index, nextDocuments.length - 1)), comparison: null };
}

/** Pure projection of pending writes onto displayed ratings/flags so optimistic state can never drift. */
function computeOptimisticMarks(
  active: CullWriteEntry | null,
  queue: readonly CullWriteEntry[],
): ReadonlyMap<string, OptimisticMarkPatch> {
  if (!active && queue.length === 0) return EMPTY_OPTIMISTIC_MARKS;
  const marks = new Map<string, OptimisticMarkPatch>();
  const apply = (entry: CullWriteEntry) => {
    if (entry.kind === 'mark') {
      if (entry.cancelled) return;
      const patch = marks.get(entry.documentId) ?? {};
      if (entry.action === 'rating') patch.rating = entry.value as number | null;
      else patch.flag = entry.value as 'pick' | 'reject' | null;
      marks.set(entry.documentId, patch);
    } else {
      const patch = marks.get(entry.documentId) ?? {};
      if (entry.field === 'rating') patch.rating = entry.sessionMark.before as number | null;
      else patch.flag = entry.sessionMark.before as 'pick' | 'reject' | null;
      marks.set(entry.documentId, patch);
    }
  };
  if (active) apply(active);
  for (const entry of queue) apply(entry);
  return marks;
}

const EMPTY_OPTIMISTIC_MARKS: ReadonlyMap<string, OptimisticMarkPatch> = new Map();

function countWaitingMarks(queue: readonly CullWriteEntry[]): number {
  return queue.filter((entry) => entry.kind === 'mark' && !entry.cancelled).length;
}

function effectiveRating(ref: LibraryDocumentRef, marks: ReadonlyMap<string, OptimisticMarkPatch>): number | null {
  const patch = marks.get(ref.id);
  if (patch && patch.rating !== undefined) return patch.rating;
  return documentRating(ref);
}

function effectiveFlag(ref: LibraryDocumentRef, marks: ReadonlyMap<string, OptimisticMarkPatch>): 'pick' | 'reject' | null {
  const patch = marks.get(ref.id);
  if (patch && patch.flag !== undefined) return patch.flag;
  return documentFlag(ref);
}

const CULL_INTERACTIVE_SELECTOR = 'button, a[href], input, select, textarea, summary, [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"]';
const OPEN_MODAL_SELECTOR = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-gimpshop-focus-layer="true"][data-state="open"]';
const CULL_DESKTOP_QUERY = '(min-width: 1024px)';
const CULL_SHORTCUTS_LABEL = 'Keyboard shortcuts';
const CULL_SHORTCUTS_TIP = 'Keyboard shortcuts (?)';
const CULL_CLOSE_TIP = 'Close';
const PhotoInfoDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/dialogs/info/PhotoInfoDialog')).PhotoInfoDialog }),
  CULL_INFO, 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 8 },
);

const CULL_ICON_BUTTON_CLASS =
  'hover:bg-control-fill-hover [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10';
// Previous/Next sit in the preview's 56 px side margins, 12 px from the edge, vertically centred: 32 px round,
// above the panes and below the closing overlay (z-20). `!` beats the size="sm" 28 px square.
const CULL_ARROW_BUTTON_CLASS =
  'absolute inset-y-0 z-10 my-auto !h-8 !w-8 !rounded-full bg-elevated shadow-[inset_0_0_0_1px_var(--hairline)] hover:bg-control-fill-hover aria-disabled:cursor-default aria-disabled:opacity-dim [@media(pointer:coarse)]:!h-10 [@media(pointer:coarse)]:!w-10 ';
const CULL_TOGGLE_ACTIVE_CLASS =
  'bg-accent-surface-strong text-accent hover:bg-accent-surface-strong hover:text-accent';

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

/**
 * Cull marks still on their way to storage, from every Cull overlay, including one that has already closed.
 * A single page-level listener asks the browser to confirm leaving while any of them is unsaved.
 */
const unsavedCullWrites = new Set<() => boolean>();
let unloadGuardInstalled = false;

function guardUnloadWhileUnsaved(unsaved: () => boolean): void {
  unsavedCullWrites.add(unsaved);
  if (unloadGuardInstalled) return;
  unloadGuardInstalled = true;
  window.addEventListener('beforeunload', (event) => {
    for (const pending of unsavedCullWrites) {
      if (pending()) {
        event.preventDefault();
        event.returnValue = '';
        return;
      }
    }
  });
}

function hasOpenModalAboveCull(root: HTMLElement | null): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>(OPEN_MODAL_SELECTOR)).some(
    (modal) => modal !== root && modal.getAttribute('data-cull-key-legend') !== 'true',
  );
}

// ── 2. Cull overlay state and write queue ────────────────────────────────────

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
 * off `useLibraryStore.cullRequest` — the project + start index — applies marks
 * optimistically for zero-lag navigation while draining durable writes in a
 * serialized background queue, supports session-scoped Cmd+Z Undo for Cull marks
 * only, and closes itself via `closeCull`.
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
  /** Every photo Cull was opened on. Writes answer to this set, so narrowing the view never drops a mark. */
  const requestedDocuments = useMemo(
    () => orderCullDocuments(projectDocuments, requestedIds),
    [projectDocuments, requestedIds],
  );
  // The ids are taken when the choice is made: a photo flagged under Unflagged stays, so Back and Undo still find it.
  const [shown, setShown] = useState<{ readonly show: CullShow; readonly ids: ReadonlySet<string> } | null>(null);
  const documents = useMemo(() => {
    const narrowed = shown ? requestedDocuments.filter(({ id }) => shown.ids.has(id)) : requestedDocuments;
    return narrowed.length > 0 ? narrowed : requestedDocuments;
  }, [requestedDocuments, shown]);
  const requestedDocumentsRef = useRef(requestedDocuments);
  requestedDocumentsRef.current = requestedDocuments;
  const documentsRef = useRef(documents);
  const prevDocumentsRef = useRef(documents);
  documentsRef.current = documents;
  const rememberPosition = cullRequest?.source === 'library' && cullRequest.rememberPosition === true;

  const startPhotoId = cullRequest?.source === 'library' ? cullRequest.startPhotoId : undefined;

  const count = documents.length;
  const rootRef = useRef<HTMLDivElement>(null);
  const continueWithoutSavingRef = useRef<HTMLButtonElement>(null);
  const retrySaveRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const shortcutsTriggerRef = useRef<HTMLButtonElement>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const closeInfo = useCallback(() => setInfoOpen(false), []);
  const [shortcutsTipQuiet, setShortcutsTipQuiet] = useState(false);
  const hasDocuments = count > 0;
  useDialogFocusRestore(hasDocuments);

  const [selection, setSelection] = useState<CullSelection>(() => {
    const savedId = rememberPosition && projectId ? readProjectGridView(projectId).cullPhotoId : undefined;
    const savedIndex = savedId === undefined ? -1 : documents.findIndex((ref) => ref.id === savedId);
    const startIndex = startPhotoId === undefined ? -1 : documents.findIndex((ref) => ref.id === startPhotoId);
    const index = startIndex >= 0 ? startIndex : savedIndex >= 0 ? savedIndex : cullRequest?.initialIndex ?? 0;
    return { index: Math.max(0, Math.min(Math.floor(index), count - 1)), comparison: null };
  });
  /** One line in place of the keys under the photo, until the next key or move: where Cull picked up, or what a key just did. */
  const [note, setNote] = useState<string | null>(() => rememberPosition && projectId !== null && selection.index > 0
    && documents[selection.index]?.id !== startPhotoId
    && documents[selection.index]?.id === readProjectGridView(projectId).cullPhotoId ? cullResumedNote(selection.index + 1) : null);
  // Synchronous selection mirror so rapid keypress bursts between renders always target the next photo.
  const selectionRef = useRef<CullSelection>(selection);
  const focusedPhotoIdRef = useRef<string | null>(
    documents[resolveCullSelection(selection, documents).focusedIndex]?.id ?? null,
  );

  // Reconcile selection synchronously during render if documents changed underneath us (e.g. external removal).
  const reconciledSelection = useMemo(() => {
    if (prevDocumentsRef.current === documents) return selection;
    return reconcileSelectionForDocuments(selectionRef.current, focusedPhotoIdRef.current, prevDocumentsRef.current, documents);
  }, [documents, selection]);

  if (prevDocumentsRef.current !== documents) {
    prevDocumentsRef.current = documents;
    selectionRef.current = reconciledSelection;
    focusedPhotoIdRef.current = documents[resolveCullSelection(reconciledSelection, documents).focusedIndex]?.id ?? null;
    if (reconciledSelection !== selection) {
      setSelection(reconciledSelection);
    }
  }

  const effectiveSelection = reconciledSelection;
  const { comparison, referenceIndex, challengerIndex, focusedIndex: safeIndex } = resolveCullSelection(effectiveSelection, documents);
  const current = documents[safeIndex] ?? null;
  const reference = documents[referenceIndex] ?? null;
  const challenger = documents[challengerIndex] ?? null;

  // Debounced cullPhotoId persistence with synchronous flush on close / pagehide / unmount.
  const pendingPositionRef = useRef<{ projectId: string; photoId: string } | null>(null);
  const flushCullPosition = useCallback(() => {
    const pending = pendingPositionRef.current;
    if (!pending) return;
    pendingPositionRef.current = null;
    writeProjectGridView(pending.projectId, { cullPhotoId: pending.photoId });
  }, []);

  const currentPhotoId = current?.id;
  useEffect(() => {
    if (!rememberPosition || !projectId || !currentPhotoId) return;
    pendingPositionRef.current = { projectId, photoId: currentPhotoId };
    const timer = window.setTimeout(flushCullPosition, CULL_POSITION_PERSIST_DEBOUNCE_MS);
    return () => { window.clearTimeout(timer); };
  }, [currentPhotoId, flushCullPosition, projectId, rememberPosition]);

  useEffect(() => () => { flushCullPosition(); }, [flushCullPosition]);

  const arrivalHighlighted = useCullArrivalHighlight(current?.id ?? null);

  const desktop = useCullDesktop();
  const [zoomLocked, setZoomLocked] = useState(false);
  const zoomLockedRef = useRef(false);
  zoomLockedRef.current = zoomLocked;
  const referenceZoom = useCullPaneZoom(reference?.id ?? null);
  const challengerZoom = useCullPaneZoom(challenger?.id ?? null);
  const activeZoom = comparison?.side === 'challenger' ? challengerZoom : referenceZoom;
  const comparing = comparison !== null;
  const { toggle: toggleActiveZoom, zoomed: activeZoomed } = activeZoom;
  const { setZoomed: setReferenceZoomed } = referenceZoom;
  const { setZoomed: setChallengerZoomed } = challengerZoom;
  /** In Compare both photos zoom together, so the same detail can be judged side by side. */
  const toggleZoom = useCallback(() => {
    if (!comparing) { toggleActiveZoom(); return; }
    setReferenceZoomed(!activeZoomed);
    setChallengerZoomed(!activeZoomed);
  }, [activeZoomed, comparing, setChallengerZoomed, setReferenceZoomed, toggleActiveZoom]);
  const pointerSideRef = useRef<CullSide | null>(null);
  /**
   * The pane under the pointer leads (the outlined one when there is none) and the other follows. A scroll of the
   * follower only puts the leader's position back, so the two can never drive each other round in a loop.
   */
  const followZoom = () => {
    if (!comparison) return;
    const leads = (pointerSideRef.current ?? comparison.side) === 'reference';
    const position = readCullZoomPosition((leads ? referenceZoom : challengerZoom).viewportRef.current);
    if (position) applyCullZoomPosition((leads ? challengerZoom : referenceZoom).viewportRef.current, position);
  };
  const cacheRef = useCullPreviewCache();
  const referencePreview = useCullPreviewWorkflow(cacheRef, cullRequest, reference, referenceZoom.zoomed);
  const challengerPreview = useCullPreviewWorkflow(cacheRef, cullRequest, challenger, challengerZoom.zoomed);
  const retireReference = referencePreview.retire;
  const retireChallenger = challengerPreview.retire;
  useCullPreviewPrefetch(cacheRef, cullRequest, documents, challenger ? challengerIndex : referenceIndex,
    referenceIndex, referenceZoom.zoomed, challenger ? challengerZoom.zoomed : referenceZoom.zoomed,
    desktop && (zoomLocked || comparison !== null));

  const currentIdRef = useRef<string | null>(current?.id ?? null);
  currentIdRef.current = current?.id ?? null;
  const cullRequestRef = useRef(cullRequest);
  cullRequestRef.current = cullRequest;
  const projectCreatedAtRef = useRef(project?.createdAt ?? 0);
  projectCreatedAtRef.current = project?.createdAt ?? 0;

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

  // --- Background write queue, optimistic overlay, and session-scoped Undo ---
  const mountedRef = useRef(true);
  const nextWriteIdRef = useRef(0);
  const activeWriteRef = useRef<CullWriteEntry | null>(null);
  const writeQueueRef = useRef<CullWriteEntry[]>([]);
  const drainingRef = useRef(false);
  const slowTimerRef = useRef<number | null>(null);
  const persistenceFailureRef = useRef<CullMarkWriteEntry | null>(null);
  const returnSelectionAfterFailureRef = useRef<CullSelection | null>(null);
  const returnCompletedAfterFailureRef = useRef<string | null>(null);
  /** Session-only stack of marks made during this Cull overlay visit (never pre-Cull grid edits or editor history). */
  const sessionUndoStackRef = useRef<SessionCullMark[]>([]);
  const closingRef = useRef(false);
  const pendingExitActionRef = useRef<CullExitAction | null>(null);
  const focusQueuedFailureRef = useRef(false);
  const completedRef = useRef<string | null>(null);
  /** Whether a mark led to the end band. Reached by only moving, the last photo can still be marked under it. */
  const endMarkedRef = useRef(false);

  const [optimisticMarks, setOptimisticMarks] = useState<ReadonlyMap<string, OptimisticMarkPatch>>(EMPTY_OPTIMISTIC_MARKS);
  const [slowSave, setSlowSave] = useState(false);
  const [activeSavingMark, setActiveSavingMark] = useState<CullWriteEntry | null>(null);
  const [waitingMarkCount, setWaitingMarkCount] = useState(0);
  const [persistenceFailure, setPersistenceFailure] = useState<CullMarkWriteEntry | null>(null);
  const [closing, setClosing] = useState(false);
  const [completedDocumentId, setCompletedDocumentId] = useState<string | null>(null);
  const [endMarked, setEndMarked] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveStatusGeneration, setLiveStatusGeneration] = useState(0);
  const announcedDocumentIdRef = useRef<string | null>(current?.id ?? null);

  const syncOptimisticMarks = useCallback(() => {
    if (!mountedRef.current) return;
    const next = computeOptimisticMarks(activeWriteRef.current, writeQueueRef.current);
    setOptimisticMarks((previous) => (previous.size === 0 && next.size === 0 ? previous : next));
  }, []);

  const clearSlowTimer = useCallback(() => {
    if (slowTimerRef.current !== null) {
      window.clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  }, []);

  const syncSavingUi = useCallback(() => {
    if (!mountedRef.current) return;
    if (closingRef.current || slowSave) {
      setActiveSavingMark(activeWriteRef.current);
      setWaitingMarkCount(countWaitingMarks(writeQueueRef.current));
    }
  }, [slowSave]);

  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  /** Empties queued writes, except `kept`, and announces how many marks were not saved. */
  const dropWaiting = useCallback((failed: CullMarkWriteEntry | null = null, kept: CullWriteEntry[] = []) => {
    const lost = countWaitingMarks(writeQueueRef.current) - countWaitingMarks(kept);
    for (const entry of writeQueueRef.current) {
      if (!kept.includes(entry) && entry.kind === 'mark') {
        entry.cancelled = true;
      }
    }
    writeQueueRef.current = kept;
    const message = [
      ...(failed ? [cullPersistenceFailure(failed.action, failed.documentTitle)] : []),
      ...(lost > 0 ? [cullPersistenceWaitingLost(lost)] : []),
    ].join(' ');
    if (message) actionsRef.current?.showToast(message, 'error');
  }, []);

  const closeAfterSaves = useCallback((wanted: boolean) => {
    closingRef.current = wanted;
    setClosing(wanted);
    if (wanted) {
      setActiveSavingMark(activeWriteRef.current);
      setWaitingMarkCount(countWaitingMarks(writeQueueRef.current));
    }
  }, []);

  const finishClose = useCallback((exitAction?: CullExitAction | null) => {
    clearSlowTimer();
    flushCullPosition();
    closingRef.current = false;
    pendingExitActionRef.current = null;
    setClosing(false);
    setSlowSave(false);
    closeCull(exitAction ?? undefined);
  }, [clearSlowTimer, closeCull, flushCullPosition]);

  // Marks keep saving after Cull closes or unmounts, so the page asks before unloading until the last one is stored.
  // The queue itself needs no flush on pagehide or a hidden tab: it waits on no timer, only on each write.
  useEffect(() => {
    guardUnloadWhileUnsaved(() => activeWriteRef.current !== null
      || writeQueueRef.current.some((entry) => entry.kind === 'undo' || !entry.cancelled)
      || persistenceFailureRef.current !== null);
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushCullPosition();
    };
    window.addEventListener('beforeunload', flushCullPosition);
    window.addEventListener('pagehide', flushCullPosition);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('beforeunload', flushCullPosition);
      window.removeEventListener('pagehide', flushCullPosition);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [flushCullPosition]);

  /**
   * Cull is going away (unmount) or now shows another request: marks already pressed still go to storage.
   * A write that failed and waits on Retry is reported instead, since nobody is left to choose.
   */
  const drainWriteQueueRef = useRef<() => Promise<void>>(async () => {});
  const handOffWaitingWrites = useCallback(() => {
    const failed = persistenceFailureRef.current;
    persistenceFailureRef.current = null;
    if (failed) {
      failed.sessionMark.failed = true;
      actionsRef.current?.showToast(cullPersistenceFailure(failed.action, failed.documentTitle), 'error');
    }
    if (writeQueueRef.current.length > 0) void drainWriteQueueRef.current();
  }, []);

  // A close waits for the running write and every press queued behind it; a failed write keeps the
  // Retry/Continue choice, while Close Now is the explicit way to leave early.
  const requestClose = useCallback((explicitExit?: CullExitAction) => {
    if (persistenceFailureRef.current && count > 0) {
      continueWithoutSavingRef.current?.focus();
      return;
    }
    const defaultExit: CullExitAction | undefined = !explicitExit && projectId && currentIdRef.current
      ? { projectId, kind: 'reveal', photoId: currentIdRef.current }
      : explicitExit;
    const active = activeWriteRef.current;
    const hasPendingForRequest = (active !== null && active.request === cullRequestRef.current)
      || writeQueueRef.current.some((entry) => entry.request === cullRequestRef.current && (entry.kind === 'undo' || !entry.cancelled));
    if (count > 0 && hasPendingForRequest) {
      pendingExitActionRef.current = defaultExit ?? null;
      closeAfterSaves(true);
      return;
    }
    finishClose(defaultExit);
  }, [closeAfterSaves, count, finishClose, projectId]);

  const onClose = useCallback(() => {
    requestClose();
  }, [requestClose]);

  const closeNow = useCallback(() => {
    // Cancel only unstarted marks; keep queued undos so an undone in-flight mark
    // still reverts in storage instead of leaving the rejected state persisted.
    for (const entry of writeQueueRef.current) {
      if (entry.kind === 'mark') entry.cancelled = true;
    }
    writeQueueRef.current = writeQueueRef.current.filter((entry) => entry.kind === 'undo');
    finishClose(pendingExitActionRef.current);
  }, [finishClose]);

  useLayoutEffect(function focusRetryAfterQueuedFailure() {
    if (persistenceFailure && focusQueuedFailureRef.current) {
      focusQueuedFailureRef.current = false;
      retrySaveRef.current?.focus();
    }
  }, [persistenceFailure]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearSlowTimer();
      handOffWaitingWrites();
      closingRef.current = false;
      pendingExitActionRef.current = null;
      focusQueuedFailureRef.current = false;
      sessionUndoStackRef.current = [];
    };
  }, [clearSlowTimer, handOffWaitingWrites]);

  useEffect(() => {
    // A new overlay request owns a different selection and session undo stack; earlier marks still save.
    clearSlowTimer();
    handOffWaitingWrites();
    returnSelectionAfterFailureRef.current = null;
    returnCompletedAfterFailureRef.current = null;
    sessionUndoStackRef.current = [];
    completedRef.current = null;
    setPersistenceFailure(null);
    setCompletedDocumentId(null);
    setSlowSave(false);
    setActiveSavingMark(null);
    setWaitingMarkCount(0);
    syncOptimisticMarks();
    closeAfterSaves(false);
    pendingExitActionRef.current = null;
    focusQueuedFailureRef.current = false;
    setShortcutsOpen(false);
    setShown(null);
  }, [clearSlowTimer, closeAfterSaves, cullRequest, handOffWaitingWrites, syncOptimisticMarks]);

  const commitSelection = useCallback((next: CullSelection) => {
    const visibleDocuments = documentsRef.current;
    const prevResolved = resolveCullSelection(selectionRef.current, visibleDocuments);
    const destination = resolveCullSelection(next, visibleDocuments);
    const prevReferenceId = visibleDocuments[prevResolved.referenceIndex]?.id ?? null;
    const prevChallengerId = visibleDocuments[prevResolved.challengerIndex]?.id ?? null;
    const nextReference = visibleDocuments[destination.referenceIndex]?.id ?? null;
    const nextChallenger = visibleDocuments[destination.challengerIndex]?.id ?? null;
    const nextFocusedId = visibleDocuments[destination.focusedIndex]?.id ?? null;

    setNote(null);
    if (completedRef.current !== null) {
      completedRef.current = null;
      setCompletedDocumentId(null);
    }
    selectionRef.current = next;
    focusedPhotoIdRef.current = nextFocusedId;
    currentIdRef.current = nextFocusedId;

    if (nextFocusedId !== null && announcedDocumentIdRef.current !== nextFocusedId) {
      announcedDocumentIdRef.current = nextFocusedId;
      const nextPhoto = visibleDocuments[destination.focusedIndex]!;
      const marks = computeOptimisticMarks(activeWriteRef.current, writeQueueRef.current);
      setLiveStatus(cullCurrentPhotoStatus(nextPhoto.title, destination.focusedIndex + 1, visibleDocuments.length, {
        flag: effectiveFlag(nextPhoto, marks),
        rating: effectiveRating(nextPhoto, marks),
      }));
    }

    const carryZoom = desktop && (zoomLockedRef.current || destination.comparison !== null);
    if (nextReference !== prevReferenceId) {
      const position = nextReference === prevChallengerId ? challengerZoom.capture(challengerPreview.showingDisplayFallback)
        : carryZoom ? referenceZoom.capture(referencePreview.showingDisplayFallback) : null;
      referenceZoom.moveTo(nextReference, position);
      retireReference();
    }
    if (nextChallenger !== prevChallengerId) {
      const position = nextChallenger === prevReferenceId ? referenceZoom.capture(referencePreview.showingDisplayFallback)
        : !carryZoom ? null
          // Opening Compare on a zoomed photo zooms the second one to the same place.
          : prevResolved.comparison ? challengerZoom.capture(challengerPreview.showingDisplayFallback)
            : referenceZoom.capture(referencePreview.showingDisplayFallback);
      challengerZoom.moveTo(nextChallenger, position);
      retireChallenger();
    }
    if (prevResolved.comparison && !destination.comparison && document.activeElement instanceof HTMLElement
      && document.activeElement.closest('[data-cull-pane]')) {
      onFocusedPreviewRemoved(document.activeElement);
    }
    setSelection(next);
  }, [challengerPreview.showingDisplayFallback, challengerZoom, desktop, onFocusedPreviewRemoved,
    referencePreview.showingDisplayFallback, referenceZoom, retireChallenger, retireReference]);

  const focusPhotoById = useCallback((photoId: string) => {
    if (!documentsRef.current.some(({ id }) => id === photoId)) {
      // Undo and a failed save go to their own photo, even one the current choice leaves out.
      documentsRef.current = requestedDocumentsRef.current;
      setShown(null);
    }
    const visibleDocuments = documentsRef.current;
    const targetIndex = visibleDocuments.findIndex(({ id }) => id === photoId);
    if (targetIndex < 0) return;
    const activeSelection = selectionRef.current;
    const resolved = resolveCullSelection(activeSelection, visibleDocuments);
    if (!resolved.comparison) {
      commitSelection({ index: targetIndex, comparison: null });
      return;
    }
    if (photoId === resolved.comparison.referenceId) {
      commitSelection({ ...activeSelection, comparison: { ...resolved.comparison, side: 'reference' } });
    } else if (photoId === resolved.comparison.challengerId) {
      commitSelection({ ...activeSelection, comparison: { ...resolved.comparison, side: 'challenger' } });
    } else {
      commitSelection({ ...activeSelection, comparison: { ...resolved.comparison, challengerId: photoId, side: 'challenger' } });
    }
  }, [commitSelection]);

  // Drop queued marks for photos that left the project while earlier marks were saving.
  useEffect(() => {
    const present = new Set(requestedDocuments.map(({ id }) => id));
    const reachable = writeQueueRef.current.filter((entry) =>
      entry.request !== cullRequest || entry.kind === 'undo' || present.has(entry.documentId));
    if (reachable.length < writeQueueRef.current.length) {
      const droppedMarks = new Set(
        writeQueueRef.current
          .filter((entry) => !reachable.includes(entry) && entry.kind === 'mark')
          .map((entry) => (entry as CullMarkWriteEntry).sessionMark),
      );
      if (droppedMarks.size > 0) {
        sessionUndoStackRef.current = sessionUndoStackRef.current.filter((mark) => !droppedMarks.has(mark));
      }
      dropWaiting(null, reachable);
      syncOptimisticMarks();
      syncSavingUi();
    }
    if (selectionRef.current.comparison && (!desktop || !comparison)) {
      commitSelection({ index: safeIndex, comparison: null });
    }
  }, [commitSelection, comparison, cullRequest, desktop, requestedDocuments, dropWaiting, safeIndex, syncOptimisticMarks, syncSavingUi]);

  // --- Serialized background write drain ---
  const drainWriteQueue = useCallback(async () => {
    if (drainingRef.current || persistenceFailureRef.current !== null) return;
    drainingRef.current = true;
    try {
      while (writeQueueRef.current.length > 0 && persistenceFailureRef.current === null) {
        const entry = writeQueueRef.current.shift()!;
        if (entry.kind === 'mark' && entry.cancelled) {
          continue;
        }
        // Writes for a closed or replaced Cull still run; only the overlay that owns them shows their progress.
        const owned = mountedRef.current
          && entry.request === cullRequestRef.current
          && useLibraryStore.getState().cullRequest === entry.request;
        if (owned && entry.kind === 'mark' && !requestedDocumentsRef.current.some(({ id }) => id === entry.documentId)) {
          sessionUndoStackRef.current = sessionUndoStackRef.current.filter((mark) => mark !== entry.sessionMark);
          actionsRef.current?.showToast(cullPersistenceWaitingLost(1), 'error');
          continue;
        }

        activeWriteRef.current = entry;
        if (!owned) {
          // Nothing on screen to update.
        } else if (closingRef.current) {
          setActiveSavingMark(entry);
          setWaitingMarkCount(countWaitingMarks(writeQueueRef.current));
        } else if (slowTimerRef.current === null) {
          slowTimerRef.current = window.setTimeout(() => {
            slowTimerRef.current = null;
            if (mountedRef.current && activeWriteRef.current !== null && persistenceFailureRef.current === null) {
              setSlowSave(true);
              setActiveSavingMark(activeWriteRef.current);
              setWaitingMarkCount(countWaitingMarks(writeQueueRef.current));
            }
          }, SLOW_SAVE_INDICATOR_MS);
        }

        if (entry.kind === 'mark') {
          try {
            const result = entry.action === 'rating'
              ? await setDocumentRating(entry.request.projectId, entry.documentId, entry.value as number | null)
              : await setDocumentFlag(entry.request.projectId, entry.documentId, entry.value as 'pick' | 'reject' | null);
            entry.sessionMark.settled = true;
            if (result.receipt !== undefined) {
              entry.sessionMark.receipt = result.receipt;
              if (result.receipt === null) {
                sessionUndoStackRef.current = sessionUndoStackRef.current.filter((mark) => mark !== entry.sessionMark);
              }
            } else if (entry.value !== entry.previousValue) {
              // Minimal test doubles may return a bare ProjectMutationResult without a receipt.
              entry.sessionMark.receipt = {
                projectId: entry.request.projectId,
                createdAt: result.status === 'missing' ? projectCreatedAtRef.current : result.project.createdAt,
                field: entry.action,
                changes: [{ id: entry.documentId, before: entry.previousValue, after: entry.value }],
              };
            }
          } catch {
            activeWriteRef.current = null;
            clearSlowTimer();
            entry.sessionMark.failed = true;
            // If the user already pressed Cmd+Z while this mark was in flight, the failed
            // write left storage in the exact undone state: drop the matching queued undo
            // and settle without showing a recovery bar or toast.
            const matchingUndoIndex = writeQueueRef.current.findIndex(
              (queued) => queued.kind === 'undo' && queued.sessionMark === entry.sessionMark,
            );
            if (matchingUndoIndex >= 0) {
              writeQueueRef.current.splice(matchingUndoIndex, 1);
              if (mountedRef.current) syncOptimisticMarks();
              continue;
            }
            const stillOwned = mountedRef.current
              && cullRequestRef.current === entry.request
              && useLibraryStore.getState().cullRequest === entry.request;
            if (!stillOwned) {
              // Nobody can choose Retry here: report it and keep saving the marks behind it.
              actionsRef.current?.showToast(cullPersistenceFailure(entry.action, entry.documentTitle), 'error');
              continue;
            }
            // Going to a photo the current choice leaves out shows every photo again, so the way back counts in that set.
            returnSelectionAfterFailureRef.current = documentsRef.current.some(({ id }) => id === entry.documentId)
              ? selectionRef.current
              : { ...selectionRef.current, index: requestedDocumentsRef.current.findIndex(({ id }) => id === currentIdRef.current) };
            returnCompletedAfterFailureRef.current = completedRef.current;
            completedRef.current = null;
            setCompletedDocumentId(null);
            focusPhotoById(entry.documentId);
            focusQueuedFailureRef.current = closingRef.current;
            closeAfterSaves(false);
            setSlowSave(false);
            setActiveSavingMark(null);
            persistenceFailureRef.current = entry;
            setPersistenceFailure(entry);
            syncOptimisticMarks();
            return;
          } finally {
            if (activeWriteRef.current === entry) activeWriteRef.current = null;
          }
        } else {
          // Session-scoped Cull mark Undo: never touches photo edits, Keep, saved results, deletions, or pre-Cull changes.
          // Holds the project's turn like the grid's Undo, and puts a value back only where the mark is still there.
          try {
            const receipt = entry.sessionMark.receipt;
            if (receipt) {
              const message = await inProjectTurn(receipt.projectId, () => undoProjectGridChange(receipt));
              if (message !== PROJECT_DOCUMENT_SELECTION_COPY.marksUndone) {
                actionsRef.current?.showToast(message, 'error');
              }
            }
          } catch {
            actionsRef.current?.showToast(cullUndoFailed(entry.documentTitle), 'error');
          } finally {
            if (activeWriteRef.current === entry) activeWriteRef.current = null;
          }
        }
      }

      clearSlowTimer();
      if (mountedRef.current) {
        setSlowSave(false);
        setActiveSavingMark(null);
        setWaitingMarkCount(0);
        syncOptimisticMarks();
      }
      if (
        closingRef.current
        && mountedRef.current
        && writeQueueRef.current.length === 0
        && persistenceFailureRef.current === null
      ) {
        finishClose(pendingExitActionRef.current);
      }
    } finally {
      drainingRef.current = false;
      if (writeQueueRef.current.length > 0 && persistenceFailureRef.current === null) {
        void drainWriteQueue();
      }
    }
  }, [clearSlowTimer, closeAfterSaves, finishClose, focusPhotoById, setDocumentFlag, setDocumentRating, syncOptimisticMarks]);
  drainWriteQueueRef.current = drainWriteQueue;

  const selectionBlocked = useCallback(
    () => persistenceFailureRef.current !== null || closingRef.current,
    [],
  );

  /** Leaves the end band with the last photo still selected. */
  const reenterFinalPhoto = useCallback(() => {
    completedRef.current = null;
    setCompletedDocumentId(null);
    setLiveStatus('');
    // The band's buttons are going away; focus anywhere else, such as the filmstrip, stays where it is.
    const active = document.activeElement;
    if (!rootRef.current?.contains(active) || active?.closest('[data-cull-complete]')) rootRef.current?.focus();
  }, []);

  /** Shows the end band. Only a mark hands focus to Done: Space also moves, and one press too many must not close Cull. */
  const showEnd = useCallback((photoId: string, marked: boolean) => {
    const visibleDocuments = documentsRef.current;
    const marks = computeOptimisticMarks(activeWriteRef.current, writeQueueRef.current);
    endMarkedRef.current = marked;
    setEndMarked(marked);
    completedRef.current = photoId;
    setCompletedDocumentId(photoId);
    setLiveStatus(cullCompleteStatus(visibleDocuments.length, cullTally(visibleDocuments.map((photo) => effectiveFlag(photo, marks)))));
    setLiveStatusGeneration((generation) => generation + 1);
  }, []);

  const navigate = useCallback((delta: number) => {
    if (selectionBlocked()) return;
    if (completedRef.current !== null) {
      // The end band stands after the last photo, so one step back is that photo.
      if (delta < 0) reenterFinalPhoto();
      if (delta > 0 || endMarkedRef.current) return;
    }
    const next = neighbouringSelection(selectionRef.current, delta, documentsRef.current);
    if (next) {
      commitSelection(next);
      return;
    }
    // One step past the last photo is the end band, so moving through without marking also reaches the result.
    const { comparison, focusedIndex } = resolveCullSelection(selectionRef.current, documentsRef.current);
    const last = documentsRef.current[focusedIndex];
    if (delta > 0 && !comparison && last) showEnd(last.id, false);
  }, [commitSelection, reenterFinalPhoto, selectionBlocked, showEnd]);

  /** Home, End and Shift+→. In Compare the pinned photo is never the target, as with the arrows. */
  const jump = useCallback((to: 'first' | 'last' | 'next-unflagged') => {
    if (selectionBlocked()) return;
    const visibleDocuments = documentsRef.current;
    const total = visibleDocuments.length;
    const activeSelection = selectionRef.current;
    const { comparison, challengerIndex, focusedIndex } = resolveCullSelection(activeSelection, visibleDocuments);
    const from = comparison ? challengerIndex : focusedIndex;
    const marks = computeOptimisticMarks(activeWriteRef.current, writeQueueRef.current);
    // Next unflagged starts over after the last photo, so it also finds the ones passed by earlier.
    const order = Array.from({ length: total }, (_, step) =>
      to === 'first' ? step : to === 'last' ? total - 1 - step : (from + 1 + step) % total);
    const target = order.find((index) => {
      const photo = visibleDocuments[index]!;
      return photo.id !== comparison?.referenceId && (to !== 'next-unflagged' || effectiveFlag(photo, marks) === null);
    });
    if (target === undefined) {
      setNote(CULL_NONE_UNFLAGGED_STATUS);
      setLiveStatus(CULL_NONE_UNFLAGGED_STATUS);
      setLiveStatusGeneration((generation) => generation + 1);
      return;
    }
    if (completedRef.current !== null) reenterFinalPhoto();
    if (target === from) return;
    commitSelection(comparison
      ? { ...activeSelection, comparison: { ...comparison, challengerId: visibleDocuments[target]!.id } }
      : { index: target, comparison: null });
  }, [commitSelection, reenterFinalPhoto, selectionBlocked]);

  const selectIndex = useCallback((nextIndex: number) => {
    if (selectionBlocked()) return;
    const visibleDocuments = documentsRef.current;
    const next = visibleDocuments[nextIndex];
    if (!next) return;
    const activeSelection = selectionRef.current;
    const resolved = resolveCullSelection(activeSelection, visibleDocuments);
    if (completedRef.current !== null) {
      completedRef.current = null;
      setCompletedDocumentId(null);
      setLiveStatus('');
      if (nextIndex === resolved.focusedIndex) {
        rootRef.current?.focus();
        return;
      }
    } else if (nextIndex === resolved.focusedIndex) {
      return;
    }
    if (!resolved.comparison) {
      commitSelection({ index: nextIndex, comparison: null });
      return;
    }
    const pair: CullSelection['comparison'] = next.id === resolved.comparison.referenceId
      ? { ...resolved.comparison, side: 'reference' }
      : { ...resolved.comparison, challengerId: next.id, side: 'challenger' };
    commitSelection({ ...activeSelection, comparison: pair });
  }, [commitSelection, selectionBlocked]);

  const [showOpen, setShowOpen] = useState(false);
  const refocusAfterShowRef = useRef(false);
  /** Goes on from the photo on screen when the choice holds it, else from the next one that does. */
  const chooseShow = (show: CullShow) => {
    if (selectionBlocked()) return;
    const all = requestedDocumentsRef.current;
    const marks = computeOptimisticMarks(activeWriteRef.current, writeQueueRef.current);
    const next = all.filter((photo) => cullShows(show, { flag: effectiveFlag(photo, marks), rating: effectiveRating(photo, marks) }));
    if (next.length === 0) return;
    const kept = new Set(next.map(({ id }) => id));
    const from = Math.max(0, all.findIndex(({ id }) => id === currentIdRef.current));
    const target = all.slice(from).find(({ id }) => kept.has(id)) ?? next[0]!;
    refocusAfterShowRef.current = true;
    documentsRef.current = next;
    setShown(show === 'all' ? null : { show, ids: kept });
    commitSelection({ index: next.indexOf(target), comparison: null });
  };

  const selectSide = useCallback((side: CullSide) => {
    if (selectionBlocked()) return;
    const activeSelection = selectionRef.current;
    const resolved = resolveCullSelection(activeSelection, documentsRef.current);
    if (!resolved.comparison || resolved.comparison.side === side) return;
    commitSelection({ ...activeSelection, comparison: { ...resolved.comparison, side } });
  }, [commitSelection, selectionBlocked]);

  const pinChallenger = useCallback(() => {
    if (selectionBlocked()) return;
    const activeSelection = selectionRef.current;
    const resolved = resolveCullSelection(activeSelection, documentsRef.current);
    if (!resolved.comparison) return;
    rootRef.current?.focus();
    commitSelection({
      index: resolved.challengerIndex,
      comparison: { referenceId: resolved.comparison.challengerId, challengerId: resolved.comparison.referenceId, side: 'reference' },
    });
  }, [commitSelection, selectionBlocked]);

  const toggleCompare = useCallback(() => {
    if (!desktop || selectionBlocked()) return;
    const activeSelection = selectionRef.current;
    const next = comparisonToggled(activeSelection, documentsRef.current);
    if (next !== activeSelection) commitSelection(next);
  }, [commitSelection, desktop, selectionBlocked]);

  const toggleZoomLock = useCallback(() => {
    if (!desktop || selectionBlocked()) return;
    const next = !zoomLockedRef.current;
    zoomLockedRef.current = next;
    setZoomLocked(next);
  }, [desktop, selectionBlocked]);

  // --- Optimistic rate / flag enqueue + immediate advance ---
  const enqueueMark = useCallback((
    action: 'rating' | 'flag',
    value: number | 'pick' | 'reject' | null,
    advance: boolean,
  ) => {
    const request = cullRequestRef.current;
    if (!request || (completedRef.current !== null && endMarkedRef.current) || persistenceFailureRef.current !== null || closingRef.current) {
      return;
    }
    const visibleDocuments = documentsRef.current;
    const activeSelection = selectionRef.current;
    const resolved = resolveCullSelection(activeSelection, visibleDocuments);
    const target = visibleDocuments[resolved.focusedIndex];
    if (!target) return;
    setNote(null);

    const currentMarks = computeOptimisticMarks(activeWriteRef.current, writeQueueRef.current);
    const previousValue = action === 'rating'
      ? effectiveRating(target, currentMarks)
      : effectiveFlag(target, currentMarks);

    const id = ++nextWriteIdRef.current;
    const sessionMark: SessionCullMark = {
      id,
      request,
      documentId: target.id,
      documentTitle: target.title,
      field: action,
      before: previousValue,
      after: value,
      receipt: null,
      settled: false,
      failed: false,
      writeEntry: null as unknown as CullMarkWriteEntry,
    };
    const writeEntry: CullMarkWriteEntry = {
      kind: 'mark',
      id,
      request,
      action,
      documentId: target.id,
      documentTitle: target.title,
      advance,
      value,
      previousValue,
      sessionMark,
      cancelled: false,
    };
    sessionMark.writeEntry = writeEntry;

    writeQueueRef.current.push(writeEntry);
    // Only real state changes belong on the session undo stack; no-op presses still
    // advance normally without consuming the next Cmd+Z.
    if (value !== previousValue) {
      sessionUndoStackRef.current.push(sessionMark);
    }
    syncOptimisticMarks();

    // Instant visual advance: never wait on IndexedDB commit before moving to the next photo.
    if (advance) {
      const next = neighbouringSelection(activeSelection, 1, visibleDocuments);
      if (next) {
        commitSelection(next);
      } else {
        showEnd(target.id, true);
      }
    }

    void drainWriteQueue();
  }, [commitSelection, drainWriteQueue, showEnd, syncOptimisticMarks]);

  const applyRating = useCallback((value: number | null, advance: boolean) => {
    enqueueMark('rating', value, advance);
  }, [enqueueMark]);

  const applyFlag = useCallback((value: 'pick' | 'reject' | null, advance: boolean) => {
    enqueueMark('flag', value, advance);
  }, [enqueueMark]);

  /** Session-only Undo: reverts only the newest pick/reject/rating made during this Cull visit. */
  const undoLastSessionMark = useCallback(() => {
    const request = cullRequestRef.current;
    if (!request || persistenceFailureRef.current !== null || closingRef.current) return;
    if (undoCullBatchReject(request, sessionUndoStackRef.current.at(-1)?.id ?? 0, activeWriteRef.current !== null || writeQueueRef.current.length > 0,
      actionsRef.current?.showToast, setLiveStatus)) return;
    while (sessionUndoStackRef.current.length > 0) {
      const mark = sessionUndoStackRef.current.pop()!;
      if (mark.request !== request || mark.failed || mark.before === mark.after) continue;
      if (mark.settled && !mark.receipt) continue;

      if (completedRef.current !== null) {
        completedRef.current = null;
        setCompletedDocumentId(null);
      }

      // If this mark has not started writing to IndexedDB yet, cancel it before dispatch (0 writes),
      // along with any trailing queued no-op writes that repeated its value.
      const queuedIndex = writeQueueRef.current.indexOf(mark.writeEntry);
      if (queuedIndex >= 0) {
        mark.writeEntry.cancelled = true;
        writeQueueRef.current.splice(queuedIndex, 1);
        for (let i = writeQueueRef.current.length - 1; i >= queuedIndex; i -= 1) {
          const queued = writeQueueRef.current[i]!;
          if (
            queued.kind === 'mark'
            && queued.request === request
            && queued.documentId === mark.documentId
            && queued.action === mark.field
            && queued.value === queued.previousValue
            && queued.value === mark.after
          ) {
            queued.cancelled = true;
            writeQueueRef.current.splice(i, 1);
          }
        }
      } else {
        writeQueueRef.current.push({
          kind: 'undo',
          id: ++nextWriteIdRef.current,
          request,
          documentId: mark.documentId,
          documentTitle: mark.documentTitle,
          field: mark.field,
          sessionMark: mark,
        });
      }

      syncOptimisticMarks();
      announcedDocumentIdRef.current = mark.documentId;
      focusPhotoById(mark.documentId);
      const undone = cullUndoStatus(mark.field, mark.after, mark.documentTitle);
      setNote(undone);
      setLiveStatus(undone);
      setLiveStatusGeneration((generation) => generation + 1);
      void drainWriteQueue();
      return;
    }
  }, [drainWriteQueue, focusPhotoById, syncOptimisticMarks]);

  const retryFailedSave = useCallback(() => {
    const failed = persistenceFailureRef.current;
    if (!failed || activeWriteRef.current !== null) return;
    persistenceFailureRef.current = null;
    failed.sessionMark.failed = false;
    setPersistenceFailure(null);

    const savedSelection = returnSelectionAfterFailureRef.current;
    const savedCompleted = returnCompletedAfterFailureRef.current;
    returnSelectionAfterFailureRef.current = null;
    returnCompletedAfterFailureRef.current = null;

    writeQueueRef.current.unshift(failed);
    syncOptimisticMarks();

    if (savedCompleted && documentsRef.current.some(({ id }) => id === savedCompleted)) {
      completedRef.current = savedCompleted;
      setCompletedDocumentId(savedCompleted);
    } else if (savedSelection) {
      commitSelection(savedSelection);
    }
    rootRef.current?.focus();
    void drainWriteQueue();
  }, [commitSelection, drainWriteQueue, syncOptimisticMarks]);

  const continueWithoutSaving = useCallback(() => {
    const failed = persistenceFailureRef.current;
    if (!failed || activeWriteRef.current !== null) return;
    persistenceFailureRef.current = null;
    sessionUndoStackRef.current = sessionUndoStackRef.current.filter((mark) => mark !== failed.sessionMark);
    setPersistenceFailure(null);

    const savedSelection = returnSelectionAfterFailureRef.current;
    returnSelectionAfterFailureRef.current = null;
    returnCompletedAfterFailureRef.current = null;

    syncOptimisticMarks();
    if (failed.advance && savedSelection) {
      const targetId = documentsRef.current[resolveCullSelection(savedSelection, documentsRef.current).focusedIndex]?.id;
      if (targetId && targetId !== failed.documentId) {
        commitSelection(savedSelection);
      }
    }
    rootRef.current?.focus();
    void drainWriteQueue();
  }, [commitSelection, drainWriteQueue, syncOptimisticMarks]);

  const executeKeyboardAction = useCallback((action: Exclude<CullAction, { type: 'consume' | 'close' }>) => {
    const isComparing = resolveCullSelection(selectionRef.current, documentsRef.current).comparison !== null;
    const advance = cullActionAdvances(action, isComparing);
    switch (action.type) {
      case 'undo':
        undoLastSessionMark();
        break;
      case 'zoom':
        if (!selectionBlocked()) toggleZoom();
        break;
      case 'compare':
        toggleCompare();
        break;
      case 'info':
        setInfoOpen(true);
        break;
      case 'lock-zoom':
        toggleZoomLock();
        break;
      case 'filter':
        if (desktop && !selectionBlocked() && requestedDocumentsRef.current.length > 1) setShowOpen(true);
        break;
      case 'switch-side': {
        const side = resolveCullSelection(selectionRef.current, documentsRef.current).comparison?.side;
        if (side) selectSide(side === 'reference' ? 'challenger' : 'reference');
        break;
      }
      case 'swap':
        pinChallenger();
        break;
      case 'navigate':
        navigate(action.delta);
        break;
      case 'jump':
        jump(action.to);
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
  }, [applyFlag, applyRating, desktop, jump, navigate, pinChallenger, selectSide, selectionBlocked, toggleCompare, toggleZoom, toggleZoomLock, undoLastSessionMark]);

  const keyHandlersRef = useRef({ executeKeyboardAction, onClose, shortcutsOpen });
  useLayoutEffect(() => { keyHandlersRef.current = { executeKeyboardAction, onClose, shortcutsOpen }; });

  // --- Scoped keyboard listener (mounted lifetime only) ---
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { executeKeyboardAction, onClose, shortcutsOpen } = keyHandlersRef.current;
      // Never swallow keys typed into an input / textarea / select / contenteditable.
      if (isTextEntryTarget(event.target)) {
        return;
      }
      if (event.key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (hasOpenModalAboveCull(rootRef.current)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) {
          if (shortcutsOpen) {
            setShortcutsTipQuiet(true);
            setShortcutsOpen(false);
          } else {
            setShortcutsOpen(true);
          }
        }
        return;
      }
      const action = cullKeyAction(event.key, {
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
      });
      if (!action) {
        return;
      }
      if (event.key === ' ' && isCullInteractiveTarget(event.target, rootRef.current)) {
        return;
      }
      if (hasOpenModalAboveCull(rootRef.current)) {
        return;
      }
      if ((action.type === 'switch-side' || action.type === 'swap')
        && !resolveCullSelection(selectionRef.current, documentsRef.current).comparison) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      setNote(null);
      // A mark moves on at once, so a key held a moment too long would mark the photos behind it, unseen.
      if (event.repeat && (action.type === 'flag' || action.type === 'rate' || action.type === 'compare' || action.type === 'switch-side' || action.type === 'swap' || action.type === 'filter' || action.type === 'lock-zoom' || action.type === 'info')) return;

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

      if (action.type === 'consume') {
        return;
      }

      if (completedRef.current !== null && endMarkedRef.current) {
        // At End-of-Cull, allow the ways back to a photo (←, Home, End, Shift+→) and Cmd+Z (undo last slip); ignore marking keys.
        // Photo Info changes nothing, so it opens here too.
        if (action.type === 'undo' || action.type === 'info' || action.type === 'jump' || action.type === 'filter' || (action.type === 'navigate' && action.delta < 0)) {
          executeKeyboardAction(action);
        }
        return;
      }

      if (persistenceFailureRef.current !== null || closingRef.current) {
        return;
      }
      if (!cullRequestRef.current) {
        return;
      }
      executeKeyboardAction(action);
    };
    // Capture phase so the overlay owns its shortcuts (including Cmd+Z and Esc)
    // before the grid or editor listeners can fire.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Keep the overlay's shortcuts available on entry without taking focus when the set changes.
  useEffect(() => {
    if (hasDocuments) rootRef.current?.focus();
  }, [hasDocuments]);

  useEffect(() => { if (!hasDocuments && cullRequest !== null) onClose(); }, [cullRequest, hasDocuments, onClose]);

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
      flag: effectiveFlag(current, optimisticMarks),
      rating: effectiveRating(current, optimisticMarks),
    }));
  }, [count, current, optimisticMarks, safeIndex]);

  useEffect(() => {
    if (completedDocumentId !== null && completedDocumentId !== current?.id) {
      completedRef.current = null;
      setCompletedDocumentId(null);
    }
  }, [completedDocumentId, current?.id]);

  // Display overlay for filmstrip badges and End-of-Cull tally so optimistic marks appear immediately.
  const displayDocuments = useMemo(() => {
    if (optimisticMarks.size === 0) return documents;
    return documents.map((ref) => {
      const patch = optimisticMarks.get(ref.id);
      if (!patch) return ref;
      const next: LibraryDocumentRef = { ...ref };
      if (patch.rating !== undefined) {
        if (patch.rating === null) delete next.rating;
        else next.rating = patch.rating;
      }
      if (patch.flag !== undefined) {
        if (patch.flag === null) delete next.flag;
        else next.flag = patch.flag;
      }
      return next;
    });
  }, [documents, optimisticMarks]);

  const showOptions = useMemo(() => CULL_SHOW_OPTIONS.map((option) => ({
    ...option,
    disabled: !requestedDocuments.some((photo) => cullShows(option.value, {
      flag: effectiveFlag(photo, optimisticMarks), rating: effectiveRating(photo, optimisticMarks),
    })),
  })), [optimisticMarks, requestedDocuments]);

  const rating = current ? effectiveRating(current, optimisticMarks) : null;
  const flag = current ? effectiveFlag(current, optimisticMarks) : null;
  const isComplete = completedDocumentId === current?.id;
  const headerControlsBlocked = persistenceFailure !== null || closing || (isComplete && endMarked);
  const filmstripBlocked = persistenceFailure !== null || closing;
  // An arrow that leads nowhere says so. In single view Next always leads somewhere: past the last photo is the end band.
  const previousBlocked = filmstripBlocked || (!isComplete && neighbouringSelection(effectiveSelection, -1, documents) === null);
  const nextBlocked = headerControlsBlocked || isComplete || (comparison !== null && neighbouringSelection(effectiveSelection, 1, documents) === null);

  // Reads optimistic + durable flags, so the header and the end band count a mark as soon as it is made.
  const tally = useMemo(() => cullTally(displayDocuments.map(documentFlag)), [displayDocuments]);
  const completeTally = cullTallySummary(tally);

  // Done is the next step after the last mark, so it takes focus.
  useLayoutEffect(() => { if (isComplete && endMarked) doneRef.current?.focus(); }, [endMarked, isComplete]);

  // Setting a flag moves on exactly as P and X do; a click that clears one stays, to re-judge.
  const clickFlag = (value: 'pick' | 'reject') => {
    if (flag === value) applyFlag(null, false);
    else applyFlag(value, cullActionAdvances({ type: 'flag', flag: value }, comparison !== null));
  };

  // Simple focus trap: wrap Tab / Shift+Tab within the overlay's focusables.
  const handleTrapKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Photo Info is portalled out of the overlay and traps its own Tab.
    if (event.target instanceof Node && !rootRef.current?.contains(event.target)) return;
    trapModalTabKey(event, rootRef.current);
  };

  // The counter starts with the "N of M" text (a wave-1 e2e contract) and only adds the project size and marks after it;
  // the project + document title and the rating/flag state read out beside it.
  const counterLabel = useMemo(
    () => cullCounterLabel(safeIndex + 1, count, projectDocuments.length, tally),
    [safeIndex, count, projectDocuments.length, tally],
  );
  const ratingFlagReadout = useMemo(() => {
    const parts: string[] = [];
    parts.push(rating !== null ? countNoun(rating, 'star') : 'Unrated');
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

  // ── 3. Cull overlay layout and controls ────────────────────────────────────

  const savingMark = activeSavingMark?.kind === 'mark' ? activeSavingMark : null;
  const showHeaderSlowSave = slowSave && !closing && !persistenceFailure && activeSavingMark !== null;
  const showClosingOverlay = closing && !persistenceFailure && activeSavingMark !== null;

  const renderPane = (side: CullSide, photo: LibraryDocumentRef) => {
    const isReference = side === 'reference';
    const sideLabel = isReference ? CULL_COMPARE_REFERENCE : CULL_COMPARE_CHALLENGER;
    const focused = comparison === null || comparison.side === side;
    const focusLabel = cullFocusPhoto(side, photo.title);
    const zoom = isReference ? referenceZoom : challengerZoom;
    // The header's buttons show only the focused photo's marks.
    const marked = displayDocuments.find((ref) => ref.id === photo.id) ?? photo;
    const paneFlag = documentFlag(marked);
    const paneRating = documentRating(marked);
    const heading = comparison ? (
      <div className={`flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 ${focused ? 'bg-accent-surface' : 'bg-elevated'}`}>
        <button
          aria-disabled={headerControlsBlocked}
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
        {paneFlag || paneRating !== null ? (
          <span className="flex shrink-0 items-center gap-1.5 px-1 text-[12px] text-secondary" data-cull-pane-marks={side}>
            {paneRating !== null ? <span className="numeric">{`${paneRating.toString()}★`}</span> : null}
            {paneFlag === 'pick' ? <><Check aria-hidden="true" className="h-3.5 w-3.5 text-accent" />Pick</> : null}
            {paneFlag === 'reject' ? <><X aria-hidden="true" className="h-3.5 w-3.5 text-danger" />Reject</> : null}
          </span>
        ) : null}
        {isReference ? null : (
          <Tooltip content={CULL_COMPARE_PIN_HINT} letterKeys side="bottom">
            <button
              aria-disabled={headerControlsBlocked}
              aria-keyshortcuts="S"
              className="btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[11px] font-medium text-secondary hover:bg-button-fill hover:text-primary"
              onClick={pinChallenger}
              type="button"
            >
              <Pin aria-hidden="true" className="h-3.5 w-3.5" />
              {CULL_COMPARE_PIN}
            </button>
          </Tooltip>
        )}
      </div>
    ) : null;
    return (
      <CullPreviewPane
        arrivalHighlighted={focused && arrivalHighlighted && !comparison}
        current={photo}
        focused={focused}
        heading={heading}
        note={focused && note !== null ? note : undefined}
        onFocusedControlRemoved={onFocusedPreviewRemoved}
        onPan={comparison ? followZoom : undefined}
        onPointerInside={(inside) => {
          if (inside) pointerSideRef.current = side;
          else if (pointerSideRef.current === side) pointerSideRef.current = null;
        }}
        onZoom={() => { if (!selectionBlocked()) toggleZoom(); }}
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
      aria-label="Cull"
      aria-modal="true"
      // OPAQUE bg-app (no /98 + backdrop-blur): a full-bleed sibling of ProjectHub,
      // it reads as a place, not an overlay — nothing may ghost through.
      // Focus rests here between keys, so no ring: P or X would otherwise frame the whole screen.
      className="absolute inset-0 z-cover flex flex-col bg-app outline-none"
      data-cull-mode="true"
      // A button pressed with the mouse would hold focus, and Space (next photo) would press it again on the next photo.
      // Buttons that open a list keep focus, and so does the photo itself, which pans with it.
      onMouseDown={(event) => {
        if (!(event.target instanceof Element) || event.target.closest('[data-cull-pane]')) return;
        const button = event.target.closest('button:not([aria-haspopup], [role="combobox"])');
        if (!button || !rootRef.current?.contains(button)) return;
        event.preventDefault();
        rootRef.current.focus();
      }}
      // Seal: the overlay lives inside #canvas-workspace, whose pointer handlers
      // run while a document is live; without this, real pointerdowns reach the
      // canvas pointer-capture path and swallow the button clicks below.
      onKeyDown={handleTrapKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
      ref={rootRef}
      role="dialog"
      tabIndex={-1}
    >
      {/* Quiet header: project + counter + title, optional non-shifting slow-save pill, rating stars, flag pair, icon controls, plain Close */}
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

        {showHeaderSlowSave ? (
          <div className="flex shrink-0 items-center gap-1.5 rounded bg-elevated px-2 py-0.5 text-[11px] text-secondary" data-cull-persistence-saving="true">
            <span>{CULL_SAVING_INLINE_LABEL}</span>
            <span className="sr-only">
              {savingMark ? cullPersistenceSaving(savingMark.action, savingMark.documentTitle) : CULL_SAVING_INLINE_LABEL}
            </span>
          </div>
        ) : null}

        {desktop && requestedDocuments.length > 1 ? (
          <Select
            className="w-[112px] shrink-0"
            disabled={filmstripBlocked}
            label={CULL_SHOW_LABEL}
            onChange={(value) => chooseShow(value as CullShow)}
            onClosed={() => {
              // After a choice the photo keys come next, and Space on the list's own button would open it again.
              if (refocusAfterShowRef.current) queueMicrotask(() => rootRef.current?.focus());
              refocusAfterShowRef.current = false;
            }}
            onOpenChange={setShowOpen}
            open={showOpen}
            options={showOptions}
            tooltip={CULL_SHOW_HINT}
            value={shown?.show ?? 'all'}
          />
        ) : null}

        <div className="flex shrink-0 items-center gap-0.5 max-[479px]:order-3 max-[479px]:w-full max-[479px]:justify-center" role="group" aria-label={CULL_RATE_GROUP} data-cull-rating="true">
          {[1, 2, 3, 4, 5].map((star) => {
            const filled = rating !== null && star <= rating;
            const starTip = `${star === 1 ? '1 star' : `${star.toString()} stars`} (${star.toString()})`;
            return (
              <Tooltip content={starTip} key={star} side="bottom">
                <button
                  aria-disabled={headerControlsBlocked}
                  aria-label={`Rate ${star === 1 ? '1 star' : `${star.toString()} stars`}`}
                  aria-pressed={filled}
                  className="btn btn-ghost focus-ring mo-press inline-flex h-7 w-7 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                  data-cull-persistence-disabled={headerControlsBlocked ? 'true' : undefined}
                  data-cull-rating-star={star.toString()}
                  // Clicking the current rating clears it (matches the tile control);
                  // clicking a different star sets it. A star click never moves on,
                  // unlike the 1–5 keys and Pick/Reject, so the user can keep adjusting.
                  onClick={() => { if (!headerControlsBlocked) applyRating(rating === star ? null : star, false); }}
                  type="button"
                >
                  <Star aria-hidden="true" className={'h-3.5 w-3.5 ' + (filled ? 'fill-primary text-primary' : '')} />
                </button>
              </Tooltip>
            );
          })}
        </div>

        <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-hairline sm:block" />

        <div className="flex shrink-0 items-center gap-0.5 rounded bg-control-fill p-0.5 max-[479px]:order-4" role="group" aria-label={CULL_FLAG_GROUP} data-cull-flag="true">
          {/* `!`: the photo's flag still shows on the end band, where the buttons are disabled and would lose their fill. */}
          <Tooltip content="Flag as pick (P)" letterKeys side="bottom">
            <button
              aria-disabled={headerControlsBlocked}
              aria-label="Flag as pick"
              aria-pressed={flag === 'pick'}
              className={
                'btn btn-ghost focus-ring mo-press inline-flex h-6 min-w-7 items-center gap-1 rounded px-2 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:min-w-10 ' +
                (flag === 'pick'
                  ? '!bg-accent-surface-strong text-primary'
                  : 'text-secondary hover:bg-control-fill-hover hover:text-primary')
              }
              data-cull-flag-pick="true"
              data-cull-persistence-disabled={headerControlsBlocked ? 'true' : undefined}
              onClick={() => { if (!headerControlsBlocked) clickFlag('pick'); }}
              type="button"
            >
              <Check aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'pick' ? 'text-accent' : '')} />
              Pick
            </button>
          </Tooltip>
          <Tooltip content="Flag as reject (X)" letterKeys side="bottom">
            <button
              aria-disabled={headerControlsBlocked}
              aria-label="Flag as reject"
              aria-pressed={flag === 'reject'}
              className={
                'btn btn-ghost focus-ring mo-press inline-flex h-6 min-w-7 items-center gap-1 rounded px-2 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:min-w-10 ' +
                (flag === 'reject'
                  ? '!bg-danger-surface-strong text-primary'
                  : 'text-secondary hover:bg-control-fill-hover hover:text-primary')
              }
              data-cull-flag-reject="true"
              data-cull-persistence-disabled={headerControlsBlocked ? 'true' : undefined}
              onClick={() => { if (!headerControlsBlocked) clickFlag('reject'); }}
              type="button"
            >
              <X aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'reject' ? 'text-danger' : '')} />
              Reject
            </button>
          </Tooltip>
        </div>

        {desktop ? (
          <div className="flex shrink-0 items-center gap-2">
            {count > 1 ? (
              <Tooltip content={CULL_COMPARE_HINT} letterKeys side="bottom">
                <IconButton
                  active={comparison !== null}
                  activeMarkOutside
                  aria-disabled={headerControlsBlocked}
                  aria-keyshortcuts="C"
                  className={`${CULL_ICON_BUTTON_CLASS} ${comparison !== null ? CULL_TOGGLE_ACTIVE_CLASS : ''}`}
                  data-cull-persistence-disabled={headerControlsBlocked ? 'true' : undefined}
                  label={CULL_COMPARE}
                  onClick={() => { if (!headerControlsBlocked) toggleCompare(); }}
                  size="sm"
                >
                  <Columns2 aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </Tooltip>
            ) : null}

            <div className="flex shrink-0 items-center rounded bg-control-fill p-0.5">
              <Tooltip content={CULL_LOCK_ZOOM_HINT} letterKeys side="bottom">
                <button
                  aria-disabled={headerControlsBlocked}
                  aria-keyshortcuts="L"
                  aria-pressed={zoomLocked}
                  className={
                    'btn btn-ghost focus-ring mo-press inline-flex h-6 items-center rounded px-2 text-[12px] font-medium tabular-nums transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-9 '
                    + (zoomLocked
                      ? 'bg-accent-surface-strong text-primary'
                      : 'text-secondary hover:bg-control-fill-hover hover:text-primary')
                  }
                  data-cull-persistence-disabled={headerControlsBlocked ? 'true' : undefined}
                  onClick={() => { if (!headerControlsBlocked) toggleZoomLock(); }}
                  type="button"
                >
                  {CULL_LOCK_ZOOM}
                </button>
              </Tooltip>
            </div>
          </div>
        ) : null}

        <Tooltip content={CULL_INFO_HINT} letterKeys side="bottom">
          <IconButton aria-keyshortcuts="I" className={CULL_ICON_BUTTON_CLASS} label={CULL_INFO} onClick={() => setInfoOpen(true)} size="sm">
            <Info aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </Tooltip>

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
              collisionPadding={8}
              className="z-dialog w-[min(300px,calc(100vw-24px))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-floating border border-hairline bg-elevated p-3.5 text-primary shadow-floating focus:outline-none data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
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
                {shortcutRows.map(({ shortcut, action }) => (
                  <div className="contents" key={shortcut}>
                    <dt>
                      <kbd className="inline-flex min-w-6 justify-center rounded bg-control-fill px-1.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-primary shadow-[inset_0_0_0_1px_var(--hairline)]">
                        {shortcutGlyphLabel(shortcut)}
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

        <Tooltip content={persistenceFailure !== null ? CULL_CLOSE_BLOCKED : CULL_CLOSE_TIP} shortcut={persistenceFailure !== null ? undefined : 'Esc'} side="bottom">
          {/* Omit aria-describedby when no save failed: an explicit undefined prop
              overwrites Tooltip's aria-describedby during Radix Slot prop merging. */}
          <IconButton
            {...(persistenceFailure !== null ? { 'aria-describedby': 'cull-close-blocked' } : {})}
            aria-disabled={persistenceFailure !== null}
            className="hover:bg-control-fill-hover max-[479px]:order-2 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
            data-cull-close="true"
            label="Close Cull"
            onClick={onClose}
            size="sm"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </Tooltip>
        {persistenceFailure !== null ? <span className="sr-only" id="cull-close-blocked">{CULL_CLOSE_BLOCKED}</span> : null}
      </header>

      {/* Save failure recovery bar (mounts only on actual write error, never during normal marking). */}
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
            onClick={retryFailedSave}
            ref={retrySaveRef}
            type="button"
          >
            Retry
          </button>
        </div>
      ) : null}

      <div className={`relative flex min-h-0 flex-1 gap-3 overflow-hidden bg-canvas ${comparison ? 'px-14 py-3' : 'px-14 py-6'}`} data-cull-preview="true">
        {showClosingOverlay ? (
          <div className="absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-hairline bg-elevated px-3 py-1.5 sm:flex-nowrap sm:px-4" data-cull-persistence-saving="true">
            <span
              aria-live="polite"
              className="min-w-0 shrink break-words text-[12px] leading-4 text-secondary"
              role="status"
            >
              {cullPersistenceClosingAfterSave(waitingMarkCount)}
            </span>
            <button
              aria-label={savingMark ? cullPersistenceCloseNowLabel(savingMark.action, savingMark.documentTitle) : CULL_PERSISTENCE_CLOSE_NOW_LABEL}
              className="btn btn-quiet focus-ring mo-press inline-flex h-7 shrink-0 items-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              data-cull-close-now="true"
              onClick={closeNow}
              type="button"
            >
              {CULL_PERSISTENCE_CLOSE_NOW_LABEL}
            </button>
            <span className={`${waitingMarkCount > 0 ? 'max-w-full shrink-0 break-words' : 'min-w-0 break-words'} text-[11px] leading-4 text-muted`}>
              {waitingMarkCount > 0 ? cullPersistenceCloseNowDrops(waitingMarkCount) : CULL_PERSISTENCE_CLOSE_NOW_EXPLANATION}
            </span>
          </div>
        ) : null}
        <Tooltip content={`${comparison ? CULL_COMPARE_PREVIOUS : CULL_PREVIOUS_PHOTO} (←)`} side="bottom">
          <IconButton
            aria-disabled={previousBlocked}
            aria-keyshortcuts="ArrowLeft"
            className={CULL_ARROW_BUTTON_CLASS + ' left-3'}
            data-cull-persistence-disabled={filmstripBlocked ? 'true' : undefined}
            label={comparison ? CULL_COMPARE_PREVIOUS : CULL_PREVIOUS_PHOTO}
            onClick={() => { if (!previousBlocked) navigate(-1); }}
            size="sm"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </Tooltip>
        {reference ? renderPane('reference', reference) : null}
        {challenger ? renderPane('challenger', challenger) : null}
        <Tooltip content={`${comparison ? CULL_COMPARE_NEXT : CULL_NEXT_PHOTO} (→)`} side="bottom">
          <IconButton
            aria-disabled={nextBlocked}
            aria-keyshortcuts="ArrowRight"
            className={CULL_ARROW_BUTTON_CLASS + ' right-3'}
            data-cull-persistence-disabled={headerControlsBlocked ? 'true' : undefined}
            label={comparison ? CULL_COMPARE_NEXT : CULL_NEXT_PHOTO}
            onClick={() => { if (!nextBlocked) navigate(1); }}
            size="sm"
          >
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      </div>

      {isComplete ? (
        <section className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-t border-hairline bg-elevated px-4 py-3" data-cull-complete="true">
          <div className="flex min-w-0 items-center gap-3">
            {tally.unflagged === 0 ? <Spot name="setDone" size={64} /> : null}
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold leading-5 text-primary">{cullCompleteHeading(count, tally)}</h2>
              {completeTally ? <p className="text-[12px] leading-4 text-secondary" data-cull-complete-tally="true">{completeTally}</p> : null}
              <p className="text-[12px] leading-4 text-muted">{CULL_COMPLETE_BACK_HINT}</p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {tally.unflagged > 0 && tally.unflagged < count ? (
              <button className={DIALOG_CANCEL_BUTTON_CLASS} data-cull-go-unflagged="true" onClick={() => jump('next-unflagged')} type="button">
                {CULL_GO_TO_UNFLAGGED_LABEL}
              </button>
            ) : null}
            {projectId && cullRequest ? <CullRejectOthersButton disabled={filmstripBlocked} documents={displayDocuments} newestWrite={() => nextWriteIdRef.current} onDone={setLiveStatus} projectId={projectId} request={cullRequest} /> : null}
            {tally.rejects > 0 && projectId ? (
              <button
                className={DIALOG_CANCEL_BUTTON_CLASS}
                data-cull-show-rejects="true"
                onClick={() => requestClose({ projectId, kind: 'filter-flag', flag: 'reject' })}
                type="button"
              >
                {CULL_SHOW_REJECTS_LABEL}
              </button>
            ) : null}
            {tally.picks > 0 && projectId ? (
              <button
                className={DIALOG_CANCEL_BUTTON_CLASS}
                data-cull-show-picks="true"
                onClick={() => requestClose({ projectId, kind: 'filter-flag', flag: 'pick' })}
                type="button"
              >
                {CULL_SHOW_PICKS_LABEL}
              </button>
            ) : null}
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-cull-done="true" onClick={onClose} ref={doneRef} type="button">
              {CULL_DONE_LABEL}
            </button>
          </div>
        </section>
      ) : null}

      <CullFilmstrip
        documents={displayDocuments}
        currentIndex={safeIndex}
        comparedId={comparison ? (comparison.side === 'reference' ? challenger : reference)?.id : undefined}
        interactionBlocked={filmstripBlocked}
        persistencePending={closing}
        selectIndex={selectIndex}
      />
      {infoOpen ? <Suspense fallback={null}><PhotoInfoDialog onClose={closeInfo} photo={displayDocuments[safeIndex] ?? current} /></Suspense> : null}
    </div>
  );
}

export default CullMode;
