import { DialogWait } from '@/ui/primitives/Waiting';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { openAskEntry } from '@/lib/shell/askEntryRouting';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { historyTimelineRowIsVisible, historyTimelineScrollports } from './historyTimelineScroll';
import {
  Bookmark,
  BookmarkPlus,
  CircleHelp,
  FileText,
  History as HistoryPanelIcon,
  Layers,
  LocateFixed,
  MoreHorizontal,
  Move,
  MousePointerSquareDashed,
  SquareDashed,
  RotateCcw,
  RotateCw,
  Search,
  ExternalLink,
  X,
  type LucideIcon,
} from 'lucide-react';
import { SlidersHorizontal, Sparkles, Trash2 } from '@/ui/icons/startupIcons';
import { Brush, PaintBucket, Pencil } from '@/ui/icons/toolIcons';
import {
  Fragment,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';

import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import {
  MAX_HISTORY_BOOKMARKS,
  MAX_HISTORY_BOOKMARK_NAME_LENGTH,
  createHistoryBookmarkAtTarget,
  deleteHistoryBookmark,
  historyBookmarkDefaultName,
  historyBookmarkStorageState,
  loadHistoryBookmarks,
  normalizeHistoryBookmarkName,
  persistHistoryBookmarks,
  reconcileHistoryBookmarks,
  renameHistoryBookmark,
  resolveHistoryBookmark,
  type HistoryBookmark,
  type HistoryBookmarkStorageState,
  type ResolvedHistoryBookmark,
} from '@/lib/history/historyBookmarks';
import {
  historyMemoryUsageMeta,
  historySummaryCopyMeta,
  historySummaryPayload,
  type HistoryMemoryUsageMeta,
} from '@/lib/history/historySummary';
import {
  HISTORY_THUMBNAIL_CACHE_MAX_BYTES,
  historyThumbnailKey,
  type HistoryThumbnailStatus,
} from '@/lib/history/historyVisuals';
import { readHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { useEditorStore } from '@/state/editorStore';
import {
  type Command,
  currentHistoryIndex,
  historyCommandTitle,
  historyEntryPhase,
  type HistoryEntryPhase,
  type HistoryIcon,
  historyIconForCommand,
  type HistoryPanelActionMeta,
  type HistoryPanelEmptyState,
  historyTimelineEntries,
  historyTimelineStats,
  stampHistoryCommands,
} from '@/state/history';
import {
  HISTORY_KIND_FILTERS,
  historyEntryActionLabel,
  historyKindFilterCount,
  historyPanelActionMeta,
  historyPanelEmptyState,
  historyPanelSearchMeta,
  historyStepTimeLabel,
} from '@/lib/history/historyPanelView';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { Dialog, SearchInput, Select, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { dropdownItemDisabledMeta } from '@/ui/primitives/dropdownMeta';
import {
  MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_CLASS, MENU_ROW_ICON_CLASS, MENU_ROW_STACKED_CLASS,
  MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS,
} from '@/ui/primitives/menuStyles';
import { useHistoryClearWorkflow } from '@/ui/hooks/useHistoryClearWorkflow';
import { HistoryClearLoadBoundary, HistoryClearLoadFailureNotice } from '@/ui/dialogs/HistoryClearLoadBoundary';
const ClearHistoryDialog = retryableSurface(async () => ({
  default: (await import('@/ui/dialogs/ClearHistoryDialog')).ClearHistoryDialog,
}), HISTORY_CLEAR_SURFACE_NAME, 'inline');
const RecordedAutomationHost = retryableSurface(() => import('./recorded-lazy/RecordedAutomationHost'), 'Automation', 'inline');
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import {
  HISTORY_BOOKMARK_CANCEL,
  HISTORY_BOOKMARK_CREATE_SUBMIT,
  HISTORY_BOOKMARK_CREATE_TITLE,
  HISTORY_BOOKMARK_CURRENT_BADGE,
  HISTORY_BOOKMARK_CURRENT_TOOLTIP,
  HISTORY_BOOKMARK_LIMIT_TOAST,
  HISTORY_BOOKMARK_NAME_HEADING,
  HISTORY_BOOKMARK_NAME_INPUT_LABEL,
  HISTORY_BOOKMARK_NAME_REQUIRED_TOAST,
  HISTORY_BOOKMARK_COUNT_SHOWN_FROM,
  HISTORY_BOOKMARK_NEW_BUTTON,
  HISTORY_BOOKMARK_RENAME_SUBMIT,
  HISTORY_BOOKMARK_RENAME_TITLE,
  HISTORY_CLEAR_FILTERS_BUTTON,
  HISTORY_CLEAR_FILTERS_LABEL,
  HISTORY_CLEAR_LABEL,
  HISTORY_CLEAR_SURFACE_NAME,
  HISTORY_COPY_SUMMARY_FAILED,
  HISTORY_COPY_SUMMARY_LABEL,
  HISTORY_KIND_FILTERS_LABEL,
  HISTORY_RECIPE_EDIT_FIRST_HINT,
  HISTORY_RECIPE_READY_HINT,
  HISTORY_RECIPE_REDO_FIRST_HINT,
  HISTORY_RECORD_HINT,
  HISTORY_RECORD_LABEL,
  HISTORY_RECORDING_BAR_LABEL,
  HISTORY_RECORD_NO_DOCUMENT_HINT,
  HISTORY_SEARCH_CLEAR_LABEL,
  HISTORY_THUMBNAIL_PLACEHOLDER_LABEL,
  HISTORY_THUMBNAIL_UNAVAILABLE_LABEL,
  HISTORY_TIMELINE_LABEL,
  HISTORY_UNDONE_DIVIDER,
  historyBookmarkDeleteLabel,
  historyBookmarkJumpLabel,
  historyBookmarkJumpTooltip,
  historyBookmarkRenameLabel,
  historyBookmarkStateLabel,
  historyFilteredTimelineScope,
  historyKindFilterTooltip,
  historyRecordingElsewhereLabel,
  historyRecordingMergedBadge,
  historyRecordingMergedSuffix,
  historyRecordingStatusLabel,
  historyRecordingStepCount,
  historyShowRecordingTabLabel,
  historySnapshotCreatedToast,
  historySnapshotDeletedToast,
  historySnapshotJumpedToast,
  historySnapshotRenamedToast,
  HISTORY_CURRENT_STATE_HIDDEN_NOTICE,
  HISTORY_FIND_CLOSE_TOOLTIP,
  HISTORY_FIND_LABEL,
  HISTORY_FIND_OPEN_TOOLTIP,
  HISTORY_MORE_ACTIONS_LABEL,
  HISTORY_SEARCH_RESULT_HINT,
  HISTORY_BOOKMARKS_ABOUT_LABEL,
  HISTORY_BOOKMARKS_HEADING,
  HISTORY_SEARCH_LABEL,
  HISTORY_SEARCH_PLACEHOLDER,
  HISTORY_SEARCH_TOOLTIP,
  HISTORY_SNAPSHOT_BOUNDARY,
  HISTORY_SNAPSHOT_CREATE_LABEL,
  HISTORY_SNAPSHOT_EMPTY_BODY,
  HISTORY_SNAPSHOT_NO_MATCHES_BODY,
  HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE,
  HISTORY_SNAPSHOT_EXPLAINER,
  HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE,
  HISTORY_SNAPSHOT_RENAME_UNAVAILABLE_NOTICE,
  HISTORY_SNAPSHOT_REVIEW_STALE_NOTICE,
  HISTORY_SNAPSHOT_REVIEW_RETIRED_NOTICE,
  HISTORY_SNAPSHOT_REFRESH_LABEL,
  HISTORY_SNAPSHOT_TARGET_MISSING_NOTICE,
  HISTORY_SNAPSHOT_SHOW_STATE_LABEL,
  HISTORY_SNAPSHOT_STATE_LABEL,
  HISTORY_SNAPSHOT_STATE_HEADING,
  HISTORY_SNAPSHOT_CHOOSE_STATE_LABEL,
  HISTORY_SNAPSHOT_CHOICE_BOUNDARY,
  historyCurrentStateReadout,
  HISTORY_FOOTER_REDO_LABEL,
  HISTORY_FOOTER_UNDO_LABEL,
  HISTORY_MEMORY_SHARE_SHOWN_FROM,
  historyDraftActionMeta,
  historyFooterRedoTitle,
  historyFooterUndoTitle,
  historyStepLimitNote,
  historySnapshotLimitLabel,
  historySnapshotMatchCount,
  historySnapshotRetentionCount,
  historySnapshotRevealLabel,
  historySnapshotRevealTooltip,
  historyStaleSnapshotNotice,
  historyTimelineRowTooltip,
} from './historyPanelCopy';
import { historySnapshotDiscovery } from './historySnapshotDiscovery';
import { useRovingRows, type RovingStopProps } from './useRovingRows';
import { useHistorySnapshotWorkflow, type HistorySnapshotReview } from './useHistorySnapshotWorkflow';
import { useHistoryTimelineReturn } from './useHistoryTimelineReturn';
import { HistoryTimelineReturnNotice, historyTimelineReturnNeedsAttention } from './HistoryTimelineReturnNotice';
import { useHistoryRecipeWorkflow } from './useHistoryRecipeWorkflow';
import type { RecordedSessionV1 } from './recorded-lazy/recordedSheetModel';
import { labeledDocumentTabs } from '@/lib/document/documentTabLabels';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { BUTTON_CHIP, BUTTON_CHIP_GHOST, BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { setHistoryRecordingDocument, useHistoryRecordingStore } from './HistoryPanelRecording';
import { HISTORY_RECIPE_WORKFLOW_COPY } from './historyRecipeWorkflowCopy';
import { useHistoryBookmarkReturnReview } from './useHistoryBookmarkReturnReview';
import {
  HISTORY_BOOKMARK_RETURN_REVIEW_COPY,
  historyBookmarkReturnReviewLabel,
  type HistoryBookmarkReturnResult,
} from './historyBookmarkReturnReviewCopy';
import { DockPanelEmpty } from './DockPanelEmpty';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Panel contracts and annotations — Local action types and the optional row annotation source define presentation data.
//   2. History panel orchestration — Timeline navigation, thumbnail requests, bookmarks, and dialogs share one document-scoped lifecycle.
//   3. Snapshot and action controls — Toast helpers and supporting controls present bookmark, action, and memory state.
//   4. Timeline rows and visuals — Roving focus, preview, thumbnail, and phase rendering stay with each history row.
// Search for "── N." to jump. Readers that parse this file as text: ../automation/shared/qr1ExhaustiveDeps.behavior.test.ts, panelDialogActionTargets.contract.test.ts, historyPanelCopy.policy.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Panel contracts and annotations ───────────────────────────────────────

const BOOKMARK_ROW_STOPS = ['jump', 'menu'] as const;
/** Shared by the enabled and the refused menu item so the accessible name cannot drift. */
const RECIPE_RECORDER_LABEL = HISTORY_RECIPE_WORKFLOW_COPY.title;

/**
 * Below this many timeline entries, with no search or kind filter active, the search box and the
 * kind chips stay behind the **Find in History** control: a short timeline is read, not searched.
 * At or above it they show without asking. `entries` counts the initial state as one entry.
 */
export const HISTORY_FIND_ENTRY_THRESHOLD = 12;

const HISTORY_SMALL_ACTION_CLASS =
  BUTTON_ICON;
const HISTORY_MENU_ITEM_CLASS = `${MENU_ROW_CLASS} ${MENU_ROW_ICON_CLASS}`;
const HISTORY_MORE_MENU_ITEM_CLASS = `${MENU_ROW_CLASS} ${MENU_ROW_STACKED_CLASS}`;

interface HistoryBookmarkPanelState {
  documentId: string | null;
  bookmarks: HistoryBookmark[];
}

type HistoryBookmarkDialogState =
  | { kind: 'create'; visit: object }
  | { bookmarkId: string; kind: 'rename' }
  | null;

// ---------------------------------------------------------------------------
// The row-annotation slot (CR4 §3.7)
//
// One nullable, caller-neutral slot. A later-loaded module may install a
// projection that turns a `Command` into a badge and an accessible suffix; with
// nothing installed — the default, and the state this panel ships in — rendering
// is behaviourally identical to what it has always been.
//
// The annotation arrives as DATA. This panel appends exactly the two strings it
// is handed and writes no word, prefix, or identifier of its own, and it never
// parses a command label or an id to decide anything. That is what keeps this
// eager module free of any concept it should not know about, while a lazy one
// can still say "this row was not you".
// ---------------------------------------------------------------------------

/** What one installed source may say about one History row. */
export interface HistoryRowAnnotationV1 {
  /** Short visible marker, e.g. a badge word. Rendered `aria-hidden`. */
  readonly badge: string;
  /** Appended to the row's accessible name, so AT is told the same thing. */
  readonly accessibleSuffix: string;
}

/** Pure and side-effect free: it must never mint an identity while rendering. */
export type HistoryRowAnnotationSourceV1 = (command: Command) => HistoryRowAnnotationV1 | null;

export { historyStepTimeLabel, stampHistoryCommands };

let historyRowAnnotationSource: HistoryRowAnnotationSourceV1 | null = null;
let historyRowAnnotationVersion = 0;
const historyRowAnnotationListeners = new Set<() => void>();

function publishHistoryRowAnnotationChange(): void {
  historyRowAnnotationVersion += 1;
  for (const listener of [...historyRowAnnotationListeners]) listener();
}

/**
 * Installs the one row-annotation source and returns its uninstall.
 *
 * Last writer wins, and uninstalling is scoped: a departing owner that is no
 * longer the installed source cannot blank a newer one. Installing grants
 * nothing — the source is read during render and can only add two strings.
 */
export function installHistoryRowAnnotationSourceV1(
  source: HistoryRowAnnotationSourceV1,
): () => void {
  historyRowAnnotationSource = source;
  publishHistoryRowAnnotationChange();
  return () => {
    if (historyRowAnnotationSource !== source) return;
    historyRowAnnotationSource = null;
    publishHistoryRowAnnotationChange();
  };
}

function subscribeHistoryRowAnnotations(listener: () => void): () => void {
  historyRowAnnotationListeners.add(listener);
  return () => {
    historyRowAnnotationListeners.delete(listener);
  };
}

function historyRowAnnotationSnapshot(): number {
  return historyRowAnnotationVersion;
}

function historyRowAnnotation(command: Command | null): HistoryRowAnnotationV1 | null {
  if (!command || !historyRowAnnotationSource) return null;
  try {
    return historyRowAnnotationSource(command);
  } catch {
    // A broken projection must never take the History panel down with it.
    return null;
  }
}

/** Rows a live recording keeps as one step: the rows to hide, the count on each row that stays, and where each hidden row went. */
export interface HistoryRecordingFoldsV1 {
  readonly hidden: ReadonlySet<number>;
  readonly merged: ReadonlyMap<number, number>;
  /** Hidden row index -> the index of the row that stands for it (the last of its group). */
  readonly keptOf: ReadonlyMap<number, number>;
}

/**
 * The recorder's own supersession rule (`recordedFromHistoryV1`): inside the recorded range, only the last
 * command per mint `supersedesKey` becomes a step, so the earlier ones are folded into that row. Display only:
 * Undo, Redo and history itself are untouched. Null when the session no longer matches the stack (another
 * document, or history rewound past its start). Every superseded row is hidden, bookmarked or not, so the rows
 * always match what Stop saves; `keptOf` lets "Show in timeline" land on the row that now stands for it.
 */
export function historyRecordingFoldsV1(
  undoStack: readonly Command[],
  session: Readonly<{ startIndex: number; anchor: Command | null }>,
): HistoryRecordingFoldsV1 | null {
  if (!Number.isSafeInteger(session.startIndex) || session.startIndex < 0 || undoStack.length < session.startIndex) return null;
  const anchor = session.startIndex === 0 ? null : undoStack[session.startIndex - 1] ?? null;
  if (anchor !== session.anchor) return null;
  const groups = new Map<string, number[]>();
  for (let index = session.startIndex; index < undoStack.length; index += 1) {
    const command = undoStack[index]!;
    const key = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command)?.lineage.supersedesKey;
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  }
  const hidden = new Set<number>();
  const merged = new Map<number, number>();
  const keptOf = new Map<number, number>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const last = group[group.length - 1]!;
    for (const index of group.slice(0, -1)) {
      hidden.add(index);
      keptOf.set(index, last);
    }
    merged.set(last, group.length);
  }
  return hidden.size > 0 ? { hidden, merged, keptOf } : null;
}

function withRecordingMerge(annotation: HistoryRowAnnotationV1 | null, count: number | undefined): HistoryRowAnnotationV1 | null {
  if (count === undefined) return annotation;
  const badge = historyRecordingMergedBadge(count);
  const accessibleSuffix = historyRecordingMergedSuffix(count);
  return annotation
    ? { badge: annotation.badge + ' · ' + badge, accessibleSuffix: annotation.accessibleSuffix + '. ' + accessibleSuffix }
    : { badge, accessibleSuffix };
}

// ── 2. History panel orchestration ───────────────────────────────────────────

/** `dockHeight`: the height the Pro dock gives History, which it sizes from this panel's measured rows and counters line. */
export function HistoryPanel({ active = true, dockHeight }: { active?: boolean; dockHeight?: number }) {
  const history = useEditorStore((state) => state.history);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  // Subscribe to the document IDENTITY, not the object. A revision bump — including every
  // coalesced drag-preview frame — must not re-render a timeline whose content did not change.
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const [recordedSession, setRecordedSession] = useState<RecordedSessionV1 | null>(null);
  useEffect(() => {
    setHistoryRecordingDocument(recordedSession?.documentId ?? null);
    return () => setHistoryRecordingDocument(null);
  }, [recordedSession]);
  // Actions admit by what the panel renders from: document id, replacement epoch and History.
  // A layer switch rewraps the document object without changing any of them, so it must not
  // refuse them. See useHistorySnapshotWorkflow for the mutation review.
  const renderedReplacementEpoch = useEditorStore.getState().documentReplacementEpoch;
  const thumbnailCache = useEditorStore((state) => state.historyThumbnailCache);
  // Subscribe to cache completion/eviction without making encoded image bytes
  // part of React state; the cache itself belongs to the active document store.
  useEditorStore((state) => state.historyThumbnailVersion);
  const actions = useCanvasActions();
  // Re-render when the row-annotation slot is installed or released. The
  // version integer is the whole snapshot: the projection itself is read per
  // row during render, from a source that mints nothing.
  useSyncExternalStore(
    subscribeHistoryRowAnnotations,
    historyRowAnnotationSnapshot,
    historyRowAnnotationSnapshot,
  );
  const hasDocument = documentId !== null;
  // A recording in another open tab is still running: say where, rather than "stopped".
  const recordingTabId = useHistoryRecordingStore((state) => state.tabId);
  const recordingElsewhereTab = recordedSession && recordedSession.documentId !== documentId && recordingTabId
    ? labeledDocumentTabs(actions?.documentTabs ?? []).find((tab) => tab.id === recordingTabId) ?? null
    : null;
  // The panel re-renders on every document revision — including every coalesced
  // drag-preview frame — so the timeline walks below are memoized on the state
  // they actually read rather than rebuilt per render.
  const entries = useMemo(() => (hasDocument ? historyTimelineEntries(history) : []), [
    // Timeline content reads only document presence plus history; using the
    // boolean keeps same-document revision objects from reminting the array.
    hasDocument,
    history,
  ]);
  // Stamping is a side effect, so it runs after commit, never while rendering; a bump re-renders the rows
  // once so they pick up the label of the step that was just stamped.
  const [, setStampTick] = useState(0);
  useEffect(() => {
    if (stampHistoryCommands(entries, Date.now())) setStampTick((tick) => tick + 1);
  }, [entries]);
  const hasHistoryCommands = history.undoStack.length > 0 || history.redoStack.length > 0;
  const currentIndex = currentHistoryIndex(history);
  const clearHistoryWorkflow = useHistoryClearWorkflow();
  const recipeWorkflow = useHistoryRecipeWorkflow();
  const RecipeRecorder = recipeWorkflow.Recorder;
  const [historySearch, setHistorySearch] = useState('');
  const [historyKindFilter, setHistoryKindFilter] = useState<HistoryIcon | null>(null);
  // Sticky once a person opens Find or types into it: clearing a filter never hides the box they
  // are working in. Only the Find control's own close hides it again.
  const [historyFindOpen, setHistoryFindOpen] = useState(false);
  const historyFindRegionId = useId();
  const historyFindFocusPendingRef = useRef(false);
  const historyMoreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const recipeSelectionPendingRef = useRef<'recipe' | 'clear' | null>(null);
  const [focusedHistoryTarget, setFocusedHistoryTarget] = useState<{
    documentId: string;
    thumbnailKey: string;
  } | null>(null);
  const historyTimelineRef = useRef<HTMLDivElement | null>(null);
  const historyStatsRef = useRef<HTMLDivElement | null>(null);
  const historyScrollPositionsRef = useRef(new Map<HTMLElement, number>());
  const historyTimelineFollowRef = useRef<{
    documentId: string | null;
    currentKey: string | null;
    following: boolean;
  } | null>(null);
  const historyTimelineFocusKeyRef = useRef<string | null>(null);
  const historyTimelineBlurPendingRef = useRef(false);
  const historySearchInputRef = useRef<HTMLInputElement | null>(null);
  const [bookmarkState, setBookmarkState] = useState<HistoryBookmarkPanelState>({
    documentId: null,
    bookmarks: [],
  });
  const [bookmarkDialog, setBookmarkDialog] = useState<HistoryBookmarkDialogState>(null);
  const [bookmarkDraftName, setBookmarkDraftName] = useState('');
  const [bookmarkNotice, setBookmarkNotice] = useState<string | null>(null);
  const [bookmarkStorageState, setBookmarkStorageState] = useState<HistoryBookmarkStorageState>('persistent');
  const snapshotWorkflow = useHistorySnapshotWorkflow();
  const bookmarkFocusRequestRef = useRef<{
    bookmarkId: string | null;
    documentId: string;
    afterDialogClose?: boolean;
  } | null>(null);
  const activeBookmarks = useMemo(
    () => (documentId !== null && bookmarkState.documentId === documentId ? bookmarkState.bookmarks : []),
    [bookmarkState, documentId],
  );
  const bookmarkReturnReview = useHistoryBookmarkReturnReview(activeBookmarks);
  const BookmarkReturnReview = bookmarkReturnReview.Body;
  const resolvedBookmarks = useMemo(
    () => (hasDocument ? reconcileHistoryBookmarks(activeBookmarks, history).resolved : []),
    [activeBookmarks, hasDocument, history],
  );
  const snapshotDiscovery = useMemo(
    () => historySnapshotDiscovery(entries, resolvedBookmarks, historySearch, historyKindFilter),
    [entries, historyKindFilter, historySearch, resolvedBookmarks],
  );
  // While this document records, rows the recorder will keep as one step show as one row (finding 15).
  const recordingFolds = useMemo(
    () => (recordedSession && recordedSession.documentId === documentId
      ? historyRecordingFoldsV1(history.undoStack, recordedSession)
      : null),
    [documentId, history.undoStack, recordedSession],
  );
  // What Stop will save: the recorded entries, each merged group counted once. Null when not recording here.
  const recordingStepCount = recordedSession && recordedSession.documentId === documentId
    && history.undoStack.length >= recordedSession.startIndex
    ? history.undoStack.length - recordedSession.startIndex - (recordingFolds?.hidden.size ?? 0)
    : null;
  const filteredEntries = useMemo(
    () => (recordingFolds
      ? snapshotDiscovery.entries.filter((entry) => !recordingFolds.hidden.has(entry.index))
      : snapshotDiscovery.entries),
    [recordingFolds, snapshotDiscovery.entries],
  );
  const focusedHistoryEntry = documentId !== null && focusedHistoryTarget?.documentId === documentId
    ? filteredEntries.find((entry) => (
        historyThumbnailKey(documentId, entry.command, entry.index) === focusedHistoryTarget.thumbnailKey
      ))
    : undefined;
  const focusableHistoryIndex = focusedHistoryEntry
    ? focusedHistoryEntry.index
    : filteredEntries.find((entry) => entry.index === currentIndex)?.index
      ?? filteredEntries[0]?.index
      ?? null;
  const filtering = historySearch.trim().length > 0 || historyKindFilter !== null;
  const historyFindBelowThreshold = entries.length < HISTORY_FIND_ENTRY_THRESHOLD;
  // A search or kind filter that is narrowing the timeline is never hidden behind Find.
  const historyFindVisible = filtering || historyFindOpen || !historyFindBelowThreshold;
  const currentEntry = entries.find((entry) => entry.index === currentIndex);
  const firstUndoneIndex = filteredEntries.find((entry) => entry.index > currentIndex)?.index ?? null;
  const currentStateHidden = filtering && !filteredEntries.some((entry) => entry.index === currentIndex);
  const stats = useMemo(() => historyTimelineStats(history), [history]);
  const kindFilterCounts = useMemo(
    () => new Map(HISTORY_KIND_FILTERS.map((filter) => [filter.icon, historyKindFilterCount(entries, filter.icon)])),
    [entries],
  );
  // The optional visual cache competes only for history's remaining byte headroom.
  // Its hard ceiling is documented in historyVisuals.ts and never changes command admission.
  const thumbnailByteCeiling = Math.min(
    HISTORY_THUMBNAIL_CACHE_MAX_BYTES,
    Math.max(0, history.maxMemoryBytes - stats.retainedMemoryBytes),
  );
  const memoryMeta = historyMemoryUsageMeta(history, thumbnailCache.memoryBytes);
  // An open Pen path, lasso or text edit takes these buttons exactly as it takes the keys and the Edit menu.
  const draftHistory = useCanvasDraftHistoryStore((state) => state.draft);
  const undoMeta = draftHistory ? historyDraftActionMeta('undo', draftHistory) : historyPanelActionMeta('undo', history, hasDocument);
  const redoMeta = draftHistory ? historyDraftActionMeta('redo', draftHistory) : historyPanelActionMeta('redo', history, hasDocument);
  const clearMeta = historyPanelActionMeta('clear', history, hasDocument);
  const copyMeta = historySummaryCopyMeta(hasDocument, filtering);
  const copySummaryDisabled = !hasDocument;
  const clearDisabled = !hasDocument || !hasHistoryCommands;
  const historySearchDisabled = !hasDocument || (entries.length <= 1 && resolvedBookmarks.length === 0);
  const historySearchMeta = historySearchDisabled
    ? historyPanelSearchMeta(hasDocument, entries.length)
    : { ariaLabel: HISTORY_SEARCH_LABEL, tooltip: HISTORY_SEARCH_TOOLTIP };
  const emptyState = !hasDocument || filteredEntries.length === 0
    ? historyPanelEmptyState({ filtering, hasDocument, query: historySearch })
    : null;
  const recipeRecorderDisabled = !hasDocument || history.undoStack.length === 0;
  const recipeRecorderTooltip = history.undoStack.length > 0
    ? HISTORY_RECIPE_READY_HINT
    : history.redoStack.length > 0
      ? HISTORY_RECIPE_REDO_FIRST_HINT
      : HISTORY_RECIPE_EDIT_FIRST_HINT;
  // The Record seat stays focusable with no photo open, so its tooltip and name say why it waits.
  const recordHint = documentId === null ? HISTORY_RECORD_NO_DOCUMENT_HINT : HISTORY_RECORD_HINT;
  const clearHistoryFilters = (event: MouseEvent<HTMLButtonElement>) => {
    const origin = event.currentTarget;
    const ownerDocument = origin.ownerDocument;
    if (
      event.detail === 0 && origin.isConnected && ownerDocument.hasFocus() &&
      ownerDocument.activeElement === origin
    ) {
      const target = historySearchDisabled ? historyMoreTriggerRef.current : historySearchInputRef.current;
      if (
        target?.isConnected && target.ownerDocument === ownerDocument &&
        !target.disabled && !target.closest('[hidden], [inert]')
      ) {
        try {
          target.focus({ preventScroll: true });
        } catch {
          // Clearing filters does not depend on the browser accepting the focus handoff.
        }
      }
    }
    setHistorySearch('');
    setHistoryKindFilter(null);
  };
  const historyFindToggleRef = useRef<HTMLButtonElement>(null);
  const toggleHistoryFind = () => {
    if (historyFindVisible) {
      // Closing Find must not leave an invisible filter narrowing the timeline.
      setHistoryFindOpen(false);
      setHistorySearch('');
      setHistoryKindFilter(null);
      return;
    }
    historyFindFocusPendingRef.current = true;
    setHistoryFindOpen(true);
  };
  const changeHistorySearch = (value: string) => {
    setHistoryFindOpen(true);
    setHistorySearch(value);
  };
  useLayoutEffect(() => {
    if (!historyFindFocusPendingRef.current || !historyFindVisible) return;
    historyFindFocusPendingRef.current = false;
    const input = historySearchInputRef.current;
    if (input?.isConnected && !input.disabled) input.focus({ preventScroll: true });
  }, [historyFindVisible]);
  const focusHistoryRow = useCallback((entryIndex: number) => {
    const row = [...(historyTimelineRef.current?.querySelectorAll<HTMLButtonElement>('[data-history-index]') ?? [])]
      .find((candidate) => Number(candidate.dataset.historyIndex) === entryIndex);
    row?.focus();
  }, []);
  useLayoutEffect(() => {
    if (historyTimelineBlurPendingRef.current) return;

    const focusKey = historyTimelineFocusKeyRef.current;
    const timeline = historyTimelineRef.current;
    if (!focusKey || !timeline || focusedHistoryEntry === undefined) return;
    if (globalThis.document.activeElement && timeline.contains(globalThis.document.activeElement)) return;

    const row = [...timeline.querySelectorAll<HTMLButtonElement>('[data-history-key]')]
      .find((candidate) => candidate.dataset.historyKey === focusKey);
    row?.focus();
  }, [filteredEntries, focusedHistoryEntry]);
  useLayoutEffect(() => {
    // Hidden, force-mounted tabs have no geometry and must not consume the first reveal.
    if (!active) return;
    const previous = historyTimelineFollowRef.current;
    const timeline = historyTimelineRef.current;
    if (!documentId || !timeline) {
      historyTimelineFollowRef.current = {
        documentId,
        currentKey: null,
        following: false,
      };
      return;
    }

    const currentEntry = entries.find((entry) => entry.index === currentIndex);
    const currentKey = currentEntry ? historyThumbnailKey(documentId, currentEntry.command, currentIndex) : null;
    const currentRow = currentKey
      ? [...timeline.querySelectorAll<HTMLButtonElement>('[data-history-key]')]
        .find((row) => row.dataset.historyKey === currentKey)
      : null;
    const following = previous?.documentId !== documentId || previous?.following === true;

    const activeElement = globalThis.document.activeElement;
    const suppressReveal = Boolean(activeElement && timeline.contains(activeElement)) || (
      activeElement instanceof HTMLElement && (
        activeElement.isContentEditable || activeElement.matches('input, textarea')
      )
    );

    if (following && !filtering && !suppressReveal && currentRow) {
      const viewport = timeline.getBoundingClientRect();
      const currentBounds = currentRow.getBoundingClientRect();
      if (currentBounds.top < viewport.top) {
        timeline.scrollTop += currentBounds.top - viewport.top;
      } else if (currentBounds.bottom > viewport.bottom) {
        timeline.scrollTop += currentBounds.bottom - viewport.bottom;
      }
      // The timeline can itself sit below a dock scrollport, especially in Pro. The newest step
      // brings the counters line below it into view first: the Pro dock reserves three rows and
      // that line, so the view ends on it with whole rows above instead of a row cut at the top.
      if (currentRow === [...timeline.querySelectorAll<HTMLButtonElement>('[data-history-key]')].at(-1)) {
        historyStatsRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
      currentRow.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    // Record layout-driven clamping before scroll events; only a later scroll changes follow intent.
    historyTimelineFollowRef.current = { documentId, currentKey, following };
    historyScrollPositionsRef.current = new Map(historyTimelineScrollports(timeline).map(viewport => [viewport, viewport.scrollTop]));
  }, [active, currentIndex, documentId, entries, filteredEntries, filtering]);
  // The follow-reveal above runs before the dock measures this panel, so it can align to a shorter
  // view. When the dock then resizes History, the newest step's counters line goes back to the
  // view's bottom edge, which starts the view on a whole row. Only History's own dock viewport moves.
  const dockHeightRef = useRef(dockHeight);
  useLayoutEffect(() => {
    if (dockHeightRef.current === dockHeight) return;
    dockHeightRef.current = dockHeight;
    const timeline = historyTimelineRef.current;
    const stats = historyStatsRef.current;
    const follow = historyTimelineFollowRef.current;
    const viewport = timeline?.closest<HTMLElement>('[data-pro-dock-scroll]');
    if (!active || filtering || !timeline || !stats || !viewport || !follow?.following || !follow.currentKey) return;
    const newestRow = [...timeline.querySelectorAll<HTMLButtonElement>('[data-history-key]')].at(-1);
    if (!newestRow || newestRow.dataset.historyKey !== follow.currentKey) return;
    const activeElement = globalThis.document.activeElement;
    if (activeElement && (timeline.contains(activeElement) || (activeElement instanceof HTMLElement && (activeElement.isContentEditable || activeElement.matches('input, textarea'))))) return;
    const margin = parseFloat(getComputedStyle(stats).scrollMarginBottom) || 0;
    viewport.scrollTop += stats.getBoundingClientRect().bottom + margin - viewport.getBoundingClientRect().bottom;
    // A History shorter than one row and its counters line keeps the step itself whole instead.
    const rowOverTop = newestRow.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    if (rowOverTop < 0) viewport.scrollTop += rowOverTop;
    historyScrollPositionsRef.current = new Map(historyTimelineScrollports(timeline).map(scrollport => [scrollport, scrollport.scrollTop]));
  }, [active, dockHeight, filtering]);
  useLayoutEffect(() => {
    const timeline = historyTimelineRef.current;
    if (!active || !timeline) return;
    const cleanups = historyTimelineScrollports(timeline).map(viewport => {
      const onScroll = () => {
        const previous = historyTimelineFollowRef.current;
        const recorded = historyScrollPositionsRef.current.get(viewport) ?? 0;
        if (!previous || previous.documentId !== documentId || Math.abs(viewport.scrollTop - recorded) <= 1) return;
        historyScrollPositionsRef.current.set(viewport, viewport.scrollTop);
        const row = [...timeline.querySelectorAll<HTMLButtonElement>('[data-history-key]')]
          .find(candidate => candidate.dataset.historyKey === previous.currentKey);
        historyTimelineFollowRef.current = {
          ...previous,
          following: Boolean(row && historyTimelineRowIsVisible(timeline, row)),
        };
      };
      viewport.addEventListener('scroll', onScroll);
      return () => viewport.removeEventListener('scroll', onScroll);
    });
    return () => cleanups.forEach(cleanup => cleanup());
  }, [active, documentId]);
  // Stable while the filtered list is: a row only re-renders when roving focus genuinely moved.
  const handleHistoryRowKeyDown = useCallback((entryIndex: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const currentPosition = filteredEntries.findIndex((entry) => entry.index === entryIndex);
    if (currentPosition < 0) return;

    let nextPosition: number;
    if (event.key === 'ArrowUp') {
      nextPosition = Math.max(0, currentPosition - 1);
    } else if (event.key === 'ArrowDown') {
      nextPosition = Math.min(filteredEntries.length - 1, currentPosition + 1);
    } else if (event.key === 'Home') {
      nextPosition = 0;
    } else if (event.key === 'End') {
      nextPosition = filteredEntries.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextEntry = filteredEntries[nextPosition];
    if (nextEntry && nextEntry.index !== entryIndex) focusHistoryRow(nextEntry.index);
  }, [filteredEntries, focusHistoryRow]);

  const requestThumbnail = useCallback((entryIndex: number, key: string) => {
    if (!hasDocument || !actions) return;
    thumbnailCache.schedule(key, (signal) => actions.captureHistoryThumbnail({ entryIndex, signal }));
  }, [
    actions,
    // Only presence is consulted; document identity belongs to the effect's
    // explicit document-id dependency, not this stable scheduler callback.
    hasDocument,
    thumbnailCache,
  ]);

  const previewHistoryRow = useCallback((entryIndex: number, key: string, label: string) => {
    if (!hasDocument || !actions) return;
    const thumbnail = thumbnailCache.thumbnail(key);
    if (thumbnail) actions.previewHistorySnapshot({ dataUrl: thumbnail.dataUrl, label });
  }, [actions, hasDocument, thumbnailCache]);

  const clearHistoryPreview = useCallback(() => {
    actions?.previewHistorySnapshot(null);
  }, [actions]);

  const clearTimelineReturnFilters = useCallback(() => {
    setHistorySearch('');
    setHistoryKindFilter(null);
  }, []);
  const timelineReturn = useHistoryTimelineReturn(history, historyTimelineRef, clearHistoryPreview, clearTimelineReturnFilters, filtering);
  // Travel replaces the document an open canvas text edit must be applied to, so the edit is finished first.
  const textDraft = inlineTextDraftAdmission(actions);
  const textDraftRef = useRef(textDraft);
  textDraftRef.current = textDraft;
  const returnToRow = timelineReturn.jump;
  const jumpToRow = useCallback((index: number) => {
    textDraftRef.current.runEdit(() => returnToRow(index));
  }, [returnToRow]);
  const returnNeedsAttention = historyTimelineReturnNeedsAttention(timelineReturn.outcome);

  // Stable across revisions so a memoized row sees byte-identical props on a drag-preview frame.
  const handleHistoryRowFocus = useCallback((index: number, thumbnailKey: string) => {
    if (documentId === null) return;
    historyTimelineFocusKeyRef.current = thumbnailKey;
    setFocusedHistoryTarget({ documentId, thumbnailKey });
  }, [documentId]);

  useEffect(() => {
    thumbnailCache.setByteCeiling(thumbnailByteCeiling);
  }, [thumbnailByteCeiling, thumbnailCache]);

  useEffect(() => {
    if (documentId === null) return undefined;
    const currentEntry = entries.find((entry) => entry.index === currentIndex) ?? null;
    const key = historyThumbnailKey(documentId, currentEntry?.command ?? null, currentIndex);
    // Let a later visit retry an earlier renderer-unavailable placeholder once
    // it becomes current again. Exact capture still happens only after idle.
    thumbnailCache.allowRetry(key);
    requestThumbnail(currentIndex, key);
    return undefined;
    // Document id is the capture boundary: the panel subscribes to the entry
    // list rather than the full document object, whose per-revision identity
    // would duplicate thumbnail requests.
  }, [currentIndex, documentId, entries, requestThumbnail, thumbnailCache]);

  // Keyed on the preview port, not the canvas authority: the authority takes a new identity on every
  // tab-state change, which cleared a hovered History preview by itself.
  const previewHistorySnapshot = actions?.previewHistorySnapshot;
  useEffect(() => () => {
    previewHistorySnapshot?.(null);
  }, [previewHistorySnapshot]);

  useEffect(() => {
    snapshotWorkflow.close();
    if (documentId === null) {
      setBookmarkState({ documentId: null, bookmarks: [] });
      setBookmarkDialog(null);
      setBookmarkNotice(null);
      setBookmarkStorageState('persistent');
      return;
    }

    const loaded = loadHistoryBookmarks(documentId);
    const reconciliation = reconcileHistoryBookmarks(loaded, history);
    let storageState = historyBookmarkStorageState(documentId);

    if (reconciliation.changed) {
      storageState = persistHistoryBookmarks(documentId, reconciliation.bookmarks).storageState;
    }

    setBookmarkState({ documentId, bookmarks: reconciliation.bookmarks });
    setBookmarkStorageState(storageState);
    setBookmarkDialog(null);
    setBookmarkNotice(reconciliation.prunedCount > 0
      ? historyStaleSnapshotNotice(reconciliation.prunedCount)
      : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Initial bookmark load is document-id scoped; the following effect owns reconciliation for later history changes.
  }, [documentId]);

  useEffect(() => {
    if (documentId === null || bookmarkState.documentId !== documentId) {
      return;
    }

    const reconciliation = reconcileHistoryBookmarks(bookmarkState.bookmarks, history);

    if (!reconciliation.changed) {
      return;
    }

    const persisted = persistHistoryBookmarks(documentId, reconciliation.bookmarks);
    setBookmarkState({ documentId, bookmarks: reconciliation.bookmarks });
    setBookmarkStorageState(persisted.storageState);

    if (reconciliation.prunedCount > 0) {
      setBookmarkNotice(historyStaleSnapshotNotice(reconciliation.prunedCount));
    }
  }, [bookmarkState, documentId, history]);

  const commitBookmarks = (bookmarks: HistoryBookmark[]) => {
    if (documentId === null) {
      return;
    }

    const persisted = persistHistoryBookmarks(documentId, bookmarks);
    setBookmarkState({ documentId, bookmarks });
    setBookmarkStorageState(persisted.storageState);
  };

  useLayoutEffect(() => {
    const request = bookmarkFocusRequestRef.current;
    if (!request || request.documentId !== documentId || bookmarkDialog !== null) return;
    bookmarkFocusRequestRef.current = null;
    const target = request.bookmarkId
      ? [...globalThis.document.querySelectorAll<HTMLButtonElement>('[data-history-snapshot-id]')]
        .find((candidate) => candidate.dataset.historySnapshotId === request.bookmarkId)
      : globalThis.document.querySelector<HTMLButtonElement>('[data-history-snapshot-create]');
    if (!target) return;
    if (!request.afterDialogClose) {
      target.focus();
      return;
    }

    // The dialog may restore to the generic canvas fallback first; a later user gesture owns focus.
    let interrupted = false;
    const cancelHandoff = () => { interrupted = true; };
    window.addEventListener('pointerdown', cancelHandoff, true);
    window.addEventListener('keydown', cancelHandoff, true);
    window.requestAnimationFrame(() => {
      window.removeEventListener('pointerdown', cancelHandoff, true);
      window.removeEventListener('keydown', cancelHandoff, true);
      if (interrupted) return;
      if (useEditorStore.getState().document?.id !== request.documentId || !target.isConnected) return;
      const active = globalThis.document.activeElement;
      const canvasFallback = globalThis.document.getElementById('canvas-workspace');
      if (active instanceof HTMLElement
        && active !== globalThis.document.body
        && active !== globalThis.document.documentElement
        && active !== canvasFallback
        && active.closest('[role="dialog"][data-state="closed"]') === null) return;
      target.focus({ preventScroll: true });
    });
  }, [activeBookmarks, bookmarkDialog, documentId]);

  const openCreateBookmarkDialog = () => {
    bookmarkReturnReview.close();
    if (recipeWorkflow.review) recipeWorkflow.close(recipeWorkflow.review.visit);
    const review = snapshotWorkflow.begin(history, documentId, renderedReplacementEpoch);
    if (!review) return;
    setBookmarkDraftName(historyBookmarkDefaultName(activeBookmarks));
    setBookmarkDialog({ kind: 'create', visit: review.visit });
  };

  const openRenameBookmarkDialog = (bookmark: HistoryBookmark) => {
    bookmarkReturnReview.close();
    if (recipeWorkflow.review) recipeWorkflow.close(recipeWorkflow.review.visit);
    snapshotWorkflow.close();
    setBookmarkDraftName(bookmark.name);
    setBookmarkDialog({ kind: 'rename', bookmarkId: bookmark.id });
  };

  const submitBookmarkDialog = () => {
    if (documentId === null || !bookmarkDialog) {
      return;
    }

    if (bookmarkDialog.kind === 'create') {
      const reviewedTarget = snapshotWorkflow.read(bookmarkDialog.visit);
      if (!reviewedTarget) return;
      const result = createHistoryBookmarkAtTarget(
        activeBookmarks, reviewedTarget.history, bookmarkDraftName, reviewedTarget.target,
      );

      if (!result.bookmark) {
        if (result.reason === 'target-unavailable') return;
        actions?.showToast(
          result.reason === 'limit-reached'
            ? HISTORY_BOOKMARK_LIMIT_TOAST
            : HISTORY_BOOKMARK_NAME_REQUIRED_TOAST,
          'error',
        );
        return;
      }

      if (!snapshotWorkflow.consume(bookmarkDialog.visit)) return;
      commitBookmarks(result.bookmarks);
      setBookmarkDialog(null);
      setBookmarkNotice(null);
      const createdId = result.bookmark.id;
      // The new row is the confirmation unless the search or kind filter hides it.
      if (!historySnapshotDiscovery(entries, reconcileHistoryBookmarks(result.bookmarks, history).resolved, historySearch, historyKindFilter)
        .bookmarks.some((bookmark) => bookmark.id === createdId)) {
        actions?.showToast(historySnapshotCreatedToast(result.bookmark.name), 'success');
      }
      return;
    }

    if (!resolvedBookmarks.some((bookmark) => bookmark.id === bookmarkDialog.bookmarkId)) {
      const reconciliation = reconcileHistoryBookmarks(activeBookmarks, history);
      if (reconciliation.changed) {
        commitBookmarks(reconciliation.bookmarks);
      }
      bookmarkFocusRequestRef.current = {
        bookmarkId: snapshotDiscovery.bookmarks[snapshotDiscovery.bookmarks.length - 1]?.id ?? null,
        documentId,
        afterDialogClose: true,
      };
      setBookmarkDialog(null);
      setBookmarkNotice(HISTORY_SNAPSHOT_RENAME_UNAVAILABLE_NOTICE);
      return;
    }

    const normalizedName = normalizeHistoryBookmarkName(bookmarkDraftName);
    if (!normalizedName) {
      actions?.showToast(HISTORY_BOOKMARK_NAME_REQUIRED_TOAST, 'error');
      return;
    }

    const renamed = renameHistoryBookmark(activeBookmarks, bookmarkDialog.bookmarkId, normalizedName);
    const renamedDiscovery = historySnapshotDiscovery(
      entries,
      reconcileHistoryBookmarks(renamed, history).resolved,
      historySearch,
      historyKindFilter,
    );
    const renamedShown = renamedDiscovery.bookmarks.some((bookmark) => bookmark.id === bookmarkDialog.bookmarkId);
    if (!renamedShown) {
      bookmarkFocusRequestRef.current = {
        bookmarkId: renamedDiscovery.bookmarks[renamedDiscovery.bookmarks.length - 1]?.id ?? null,
        documentId,
        afterDialogClose: true,
      };
    }
    commitBookmarks(renamed);
    setBookmarkDialog(null);
    setBookmarkNotice(null);
    if (!renamedShown) actions?.showToast(historySnapshotRenamedToast(normalizedName), 'success');
  };

  /** `showInReview` is the return review's own report; when it says the review has closed, the panel reports instead. */
  const jumpToBookmark = (
    bookmark: HistoryBookmark, showInReview?: (result: HistoryBookmarkReturnResult) => boolean,
  ): HistoryBookmarkReturnResult | { readonly status: 'loading' } => {
    const present = !showInReview;
    if (textDraft.canvasDraftIsOpen()) {
      if (present) setBookmarkNotice(textPlacementCopy.finishCanvasDraft);
      return { status: 'refused', notice: textPlacementCopy.finishCanvasDraft };
    }
    const outcome = snapshotWorkflow.jump(bookmark, documentId, (loaded) => {
      if (showInReview?.(loaded)) return;
      // A photo switched to during the load has its own notices.
      if (useEditorStore.getState().document?.id !== documentId) return;
      if (loaded.status !== 'confirmed') { setBookmarkNotice(loaded.notice); return; }
      setBookmarkNotice(null);
      // The preview was closed mid-load, so say why the photo changed. After a row's own click the timeline shows it.
      if (showInReview) actions?.showToast(historySnapshotJumpedToast(loaded.name), 'success');
    });

    if (outcome.status === 'loading') {
      setBookmarkNotice(null);
      return { status: 'loading' };
    }

    if (outcome.status === 'missing') {
      const reconciliation = reconcileHistoryBookmarks(activeBookmarks, outcome.history);
      commitBookmarks(reconciliation.bookmarks);
      if (present) setBookmarkNotice(historyStaleSnapshotNotice(Math.max(1, reconciliation.prunedCount)));
      return { status: 'missing' };
    }

    if (outcome.status !== 'confirmed') {
      if (present) setBookmarkNotice(outcome.notice);
      return outcome;
    }
    setBookmarkNotice(null);
    return outcome;
  };

  const reviewBookmarkReturn = (bookmark: HistoryBookmark, origin: HTMLButtonElement) => {
    snapshotWorkflow.close();
    setBookmarkDialog(null);
    if (recipeWorkflow.review) recipeWorkflow.close(recipeWorkflow.review.visit);
    bookmarkReturnReview.begin(bookmark, origin);
  };
  const openRecipeReview = (origin: HTMLButtonElement) => {
    bookmarkReturnReview.close();
    snapshotWorkflow.close();
    setBookmarkDialog(null);
    recipeWorkflow.begin(origin);
  };

  const showBookmarkInTimeline = (bookmark: HistoryBookmark, origin: HTMLButtonElement) => {
    const ownerDocument = origin.ownerDocument;
    const timeline = historyTimelineRef.current;
    const panel = origin.closest<HTMLElement>('[data-history-document-id]');
    const liveState = useEditorStore.getState();
    if (
      documentId === null || liveState.document?.id !== documentId || liveState.documentReplacementEpoch !== renderedReplacementEpoch ||
      liveState.history !== history || !origin.isConnected || origin.disabled ||
      origin.dataset.historySnapshotRevealId !== bookmark.id || !ownerDocument.hasFocus() ||
      ownerDocument.visibilityState === 'hidden' || !timeline?.isConnected || !panel?.isConnected ||
      timeline.ownerDocument !== ownerDocument || timeline.closest('[data-history-document-id]') !== panel ||
      panel.dataset.historyDocumentId !== documentId
    ) {
      setBookmarkNotice(HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE);
      return;
    }

    const retainedBookmark = activeBookmarks.find((candidate) => candidate.id === bookmark.id);
    const resolved = retainedBookmark ? resolveHistoryBookmark(retainedBookmark, liveState.history) : null;
    // A bookmark on a change the recording merged shows the row that now stands for it.
    const shownIndex = resolved ? recordingFolds?.keptOf.get(resolved.entryIndex) ?? resolved.entryIndex : null;
    const entry = shownIndex !== null ? filteredEntries.find((candidate) => candidate.index === shownIndex) : null;
    if (!entry) {
      setBookmarkNotice(HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE);
      return;
    }
    const key = historyThumbnailKey(documentId, entry.command, entry.index);
    const rows = [...timeline.querySelectorAll<HTMLButtonElement>('[data-history-key]')]
      .filter((candidate) => candidate.dataset.historyKey === key);
    const row = rows[0];
    const view = ownerDocument.defaultView;
    const visible = (element: HTMLElement): boolean => {
      if (!view || !element.isConnected || element.getClientRects().length === 0) return false;
      for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
        if (ancestor.hidden || ancestor.hasAttribute('inert') || ancestor.getAttribute('aria-hidden') === 'true') return false;
        const style = view.getComputedStyle(ancestor);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
          || style.opacity === '0') return false;
      }
      return true;
    };
    if (
      rows.length !== 1 || !row || row.disabled || row.ownerDocument !== ownerDocument ||
      row.dataset.historyIndex !== entry.index.toString() || row.getAttribute('role') !== 'option' ||
      !visible(origin) || !visible(timeline) || !visible(row)
    ) {
      setBookmarkNotice(HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE);
      return;
    }

    try {
      row.focus({ preventScroll: true });
    } catch {
      setBookmarkNotice(HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE);
      return;
    }
    // Focus listeners can publish synchronously; a different live state must not receive this scroll.
    const afterFocus = useEditorStore.getState();
    if (
      ownerDocument.activeElement !== row || !row.isConnected || !timeline.isConnected ||
      historyTimelineRef.current !== timeline || !panel.isConnected ||
      timeline.closest('[data-history-document-id]') !== panel || panel.dataset.historyDocumentId !== documentId ||
      !timeline.contains(row) || row.disabled || row.dataset.historyKey !== key ||
      row.dataset.historyIndex !== entry.index.toString() || row.getAttribute('role') !== 'option' ||
      !visible(timeline) || !visible(row) ||
      afterFocus.document?.id !== documentId ||
      afterFocus.documentReplacementEpoch !== renderedReplacementEpoch || afterFocus.history !== history
    ) {
      setBookmarkNotice(HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE);
      return;
    }
    try {
      // The dock's scroll padding clears its sticky header across the row's scroll ancestors.
      row.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
    } catch {
      setBookmarkNotice(HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE);
      return;
    }
    setBookmarkNotice(null);
  };

  const removeBookmark = (bookmark: HistoryBookmark) => {
    const removedIndex = snapshotDiscovery.bookmarks.findIndex((candidate) => candidate.id === bookmark.id);
    const fallback = snapshotDiscovery.bookmarks[removedIndex - 1] ?? snapshotDiscovery.bookmarks[removedIndex + 1] ?? null;
    if (documentId !== null) {
      bookmarkFocusRequestRef.current = { bookmarkId: fallback?.id ?? null, documentId };
    }
    commitBookmarks(deleteHistoryBookmark(activeBookmarks, bookmark.id));
    setBookmarkNotice(null);
    actions?.showToast(historySnapshotDeletedToast(bookmark.name), 'success');
  };
  const copyHistorySummary = async () => {
    if (documentId === null) {
      return;
    }

    try {
      // The panel subscribes to the document id, so the name is read at call time — and omitted
      // if the document went away while this async handler was in flight.
      const documentName = useEditorStore.getState().document?.name;
      const scope = filtering ? {
        entries: filteredEntries,
        label: historyFilteredTimelineScope(filteredEntries.length, entries.length),
      } : null;
      const payload = historySummaryPayload(history, {
        ...(documentName ? { documentName } : {}),
        ...(scope ? { scope } : {}),
      });
      await copyTextToClipboard(payload.text);
      actions?.showToast(payload.successMessage, 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, HISTORY_COPY_SUMMARY_FAILED), 'error');
    }
  };

  return (
    <div
      className="space-y-2 p-3"
      data-history-document-id={documentId ?? undefined}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented || event.key !== 'ArrowDown' ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
        ) return;

        const input = historySearchInputRef.current;
        const timeline = historyTimelineRef.current;
        if (
          !input?.isConnected || input.disabled || event.target !== input ||
          input.ownerDocument.activeElement !== input || input.value !== historySearch ||
          !event.currentTarget.contains(input) || !timeline?.isConnected ||
          timeline.ownerDocument !== input.ownerDocument ||
          !event.currentTarget.contains(timeline) || event.currentTarget.closest('[hidden], [inert]') ||
          documentId === null || focusableHistoryIndex === null
        ) return;

        const liveState = useEditorStore.getState();
        if (liveState.document?.id !== documentId || liveState.history !== history) return;

        const seats = timeline.querySelectorAll<HTMLButtonElement>('[data-history-index][tabindex="0"]');
        const row = seats[0];
        if (
          seats.length !== 1 || !row?.isConnected || row.disabled ||
          row.closest('[hidden], [inert]') || row.dataset.historyIndex !== focusableHistoryIndex.toString()
        ) return;

        row.focus();
        if (input.ownerDocument.activeElement === row) event.preventDefault();
      }}
    >
      {recordedSession && recordingElsewhereTab ? (
        <div className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden" data-history-recording-row="" data-history-recording-elsewhere="">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-danger-action" />
          <span className="min-w-0 truncate text-[11px]" title={historyRecordingElsewhereLabel(recordingElsewhereTab.title)}>{historyRecordingElsewhereLabel(recordingElsewhereTab.title)}</span>
          <Tooltip content={historyShowRecordingTabLabel(recordingElsewhereTab.title)} side="bottom">
            <button
              aria-label={historyShowRecordingTabLabel(recordingElsewhereTab.title)}
              className={HISTORY_SMALL_ACTION_CLASS}
              data-history-show-recording-tab=""
              disabled={actions?.documentTabsBusy ?? true}
              onClick={() => { if (actions && !actions.documentTabsBusy) void actions.switchDocumentTab(recordingElsewhereTab.id); }}
              type="button"
            >
              <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" focusable="false" />
            </button>
          </Tooltip>
        </div>
      ) : null}
      {recordedSession ? (
        // Stays mounted while another tab shows: the host owns the capture, first raster and any open sheet.
        // The plain wrapper carries `hidden`: a display utility on the same element would beat preflight's
        // [hidden] rule. The sheet is a portaled modal Dialog, so this wrapper does not hide it.
        // The bar's own dot and word show only while the host shows a live count ([data-recording-label]);
        // the host's dot just before that label is hidden so the bar reads "● Recording · N steps · Stop · Cancel".
        // Both are aria-hidden: the host's status line already says "Recording N steps…" to a screen reader.
        <div hidden={recordingElsewhereTab ? true : undefined}>
          <div
            aria-label={HISTORY_RECORDING_BAR_LABEL}
            className="group/recbar flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden rounded-floating border border-hairline bg-control-fill px-2 py-1 has-[[data-recording-label]]:border-danger-action has-[[data-recording-label]]:bg-danger-surface [&_[data-recording-label]]:hidden [&_span:has(+[data-recording-label])]:hidden"
            data-history-recording-bar=""
            data-history-recording-row=""
            role="group"
          >
            <span aria-hidden="true" className="hidden shrink-0 items-center gap-1.5 group-has-[[data-recording-label]]/recbar:inline-flex" data-history-recording-word="">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-danger-action motion-reduce:animate-none" />
              <span className="text-[11px] font-medium text-primary">{HISTORY_RECORDING_BAR_LABEL}</span>
              <span className="text-[11px] text-muted">·</span>
            </span>
            {recordingStepCount !== null ? (
              // The bar's own count replaces the host's (hidden above): it counts merged changes once, as Stop saves them.
              <span
                aria-live="polite"
                className="hidden min-w-0 truncate text-[11px] text-primary group-has-[[data-recording-label]]/recbar:inline"
                data-history-recording-count=""
                title={historyRecordingStatusLabel(recordingStepCount)}
              >
                <span aria-hidden="true">{historyRecordingStepCount(recordingStepCount)}</span>
                <span className="sr-only">{historyRecordingStatusLabel(recordingStepCount)}</span>
              </span>
            ) : null}
            <Suspense fallback={null}>
              <RecordedAutomationHost onEnd={() => setRecordedSession(null)} session={recordedSession} />
            </Suspense>
          </div>
        </div>
      ) : null}
      <div className="flex items-center gap-1">
        <div className="flex items-center gap-0.5">
          <HistoryActionButton
            disabled={draftHistory ? !draftHistory.canUndo : !hasDocument || history.undoStack.length === 0}
            icon={RotateCcw}
            keepsCanvasFocus={draftHistory !== null}
            meta={undoMeta}
            onClick={() => { if (draftHistory) draftHistory.step('undo'); else undo('press'); }}
          />
          <HistoryActionButton
            disabled={draftHistory ? !draftHistory.canRedo : !hasDocument || history.redoStack.length === 0}
            icon={RotateCw}
            keepsCanvasFocus={draftHistory !== null}
            meta={redoMeta}
            onClick={() => { if (draftHistory) draftHistory.step('redo'); else redo('press'); }}
          />
        </div>
        {recordedSession ? null : (
          <Tooltip content={recordHint} side="bottom">
            <button
              className={BUTTON_CHIP}
              aria-disabled={documentId === null || undefined}
              aria-label={HISTORY_RECORD_LABEL + ': ' + recordHint}
              data-testid="drive-history-record"
              onClick={() => {
                if (documentId === null) return;
                const stack = useEditorStore.getState().history.undoStack;
                setRecordedSession({ documentId, startIndex: stack.length, anchor: stack[stack.length - 1] ?? null });
              }}
              type="button"
            >
              <span>{HISTORY_RECORD_LABEL}</span>
            </button>
          </Tooltip>
        )}
        <div className="ml-auto flex items-center gap-0.5">
          {historyFindBelowThreshold ? (
            <HistoryFindToggle
              buttonRef={historyFindToggleRef}
              controls={historyFindRegionId}
              disabled={historySearchDisabled && !historyFindVisible}
              disabledTooltip={historySearchMeta.tooltip}
              expanded={historyFindVisible}
              onToggle={toggleHistoryFind}
            />
          ) : null}
          <DropdownMenu.Root>
            <Tooltip content={HISTORY_MORE_ACTIONS_LABEL} side="bottom">
              <DropdownMenu.Trigger asChild>
                <button
                  aria-label={HISTORY_MORE_ACTIONS_LABEL}
                  className={HISTORY_SMALL_ACTION_CLASS}
                  onKeyDown={imeSafeActivation}
                  ref={historyMoreTriggerRef}
                  type="button"
                >
                  <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                </button>
              </DropdownMenu.Trigger>
            </Tooltip>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                {...MENU_PLACEMENT}
                className={'min-w-[230px] ' + MENU_SURFACE_CLASS}
                data-gimpshop-focus-layer="true"
                onCloseAutoFocus={(event) => {
                  const pending = recipeSelectionPendingRef.current;
                  if (!pending) return;
                  recipeSelectionPendingRef.current = null;
                  const trigger = historyMoreTriggerRef.current;
                  if (!trigger?.isConnected) return;
                  // The recorder admits itself only from a visible, focused opener, and the open menu
                  // hides the rest of the page from assistive technology. Begin once the menu has
                  // released the page, from the trigger the recorder will return focus to.
                  event.preventDefault();
                  trigger.focus({ preventScroll: true });
                  if (pending === 'clear') clearHistoryWorkflow.begin(trigger);
                  else openRecipeReview(trigger);
                }}
                sideOffset={4}
              >
                {/* The refused item stays focusable and names its reason, as the refused button did:
                    Radix's `disabled` would skip it in keyboard navigation. */}
                <DropdownMenu.Item
                  {...(recipeRecorderDisabled ? REFUSED_ROW_PROPS : {})}
                  aria-label={recipeRecorderDisabled
                    ? dropdownItemDisabledMeta(RECIPE_RECORDER_LABEL, true, recipeRecorderTooltip).ariaLabel
                    : RECIPE_RECORDER_LABEL}
                  className={HISTORY_MORE_MENU_ITEM_CLASS}
                  onKeyDown={imeSafeActivation}
                  onSelect={(event) => {
                    if (recipeRecorderDisabled) {
                      event.preventDefault();
                      return;
                    }
                    recipeSelectionPendingRef.current = 'recipe';
                  }}
                >
                  <span className={MENU_ROW_DIM_CLASS}>{RECIPE_RECORDER_LABEL}</span>
                  <span className="text-[11px] leading-4 text-secondary">{recipeRecorderTooltip}</span>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  {...(copySummaryDisabled ? REFUSED_ROW_PROPS : {})}
                  aria-label={copyMeta.ariaLabel}
                  className={HISTORY_MORE_MENU_ITEM_CLASS}
                  onKeyDown={imeSafeActivation}
                  onSelect={(event) => {
                    if (copySummaryDisabled) {
                      event.preventDefault();
                      return;
                    }
                    void copyHistorySummary();
                  }}
                >
                  <span className={MENU_ROW_DIM_CLASS}>{HISTORY_COPY_SUMMARY_LABEL}</span>
                </DropdownMenu.Item>
                <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
                <DropdownMenu.Item
                  {...(clearDisabled ? REFUSED_ROW_PROPS : {})}
                  aria-label={clearMeta.ariaLabel}
                  className={`${MENU_ROW_DANGER_CLASS} ${MENU_ROW_STACKED_CLASS}`}
                  onKeyDown={imeSafeActivation}
                  onSelect={(event) => {
                    if (clearDisabled) {
                      event.preventDefault();
                      return;
                    }
                    recipeSelectionPendingRef.current = 'clear';
                  }}
                >
                  <span className={MENU_ROW_DIM_CLASS}>{HISTORY_CLEAR_LABEL}</span>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      {historyFindVisible ? (
        <div className="space-y-2" id={historyFindRegionId}>
          <SearchInput
            clearLabel={HISTORY_SEARCH_CLEAR_LABEL}
            countLabel={filtering ? filteredEntries.length.toString() + '/' + entries.length.toString() : undefined}
            disabled={historySearchDisabled}
            disabledLabel={historySearchMeta.ariaLabel}
            disabledTooltip={historySearchMeta.tooltip}
            inputRef={historySearchInputRef}
            label={historySearchMeta.ariaLabel}
            onKeyDown={(event) => {
              // A box the magnifier opened closes on Escape once empty, back to the magnifier; an always-shown box blurs.
              if (event.key !== 'Escape' || event.nativeEvent.isComposing || historySearch || !historyFindBelowThreshold) return;
              event.preventDefault();
              event.stopPropagation();
              toggleHistoryFind();
              historyFindToggleRef.current?.focus();
            }}
            onChange={changeHistorySearch}
            onClear={() => setHistorySearch('')}
            placeholder={HISTORY_SEARCH_PLACEHOLDER}
            value={historySearch}
          />
          {!historySearchDisabled && historySearch.trim() && filteredEntries.length > 0 ? (
            <p className="text-[11px] text-muted">{HISTORY_SEARCH_RESULT_HINT}</p>
          ) : null}
          {hasDocument && (hasHistoryCommands || filtering) ? (
            <div className="flex flex-wrap items-center gap-1">
              {hasHistoryCommands ? <div aria-label={HISTORY_KIND_FILTERS_LABEL} className="flex flex-wrap gap-1" role="group">
                {HISTORY_KIND_FILTERS.map((filter) => {
                  const active = historyKindFilter === filter.icon;
                  const count = kindFilterCounts.get(filter.icon) ?? 0;
                  // A chip with nothing to show is noise; the active chip stays so it can be cleared.
                  if (count === 0 && !active) return null;
                  const Icon = iconComponentForHistoryIcon(filter.icon);
                  const countLabel = count.toString();

                  return (
                    <Tooltip
                      content={historyKindFilterTooltip(active, filter.label, count)}
                      key={filter.query}
                      side="bottom"
                    >
                      <button
                        aria-pressed={active}
                        className={clsx(
                          'btn btn-ghost focus-ring mo-press inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors duration-150 ease-pro',
                          active
                            ? 'bg-accent-surface-strong text-primary'
                            : 'bg-button-fill text-secondary hover:bg-button-fill-hover hover:text-primary',
                        )}
                        onClick={() => {
                          setHistoryFindOpen(true);
                          setHistoryKindFilter(active ? null : filter.icon);
                        }}
                        type="button"
                      >
                        <Icon aria-hidden="true" className="h-3 w-3" />
                        {filter.label}
                        <span className="numeric text-[11px] opacity-80">{countLabel}</span>
                      </button>
                    </Tooltip>
                  );
                })}
              </div> : null}
              {filtering ? (
                <Tooltip content={HISTORY_CLEAR_FILTERS_LABEL} side="bottom">
                  <button
                    aria-label={HISTORY_CLEAR_FILTERS_LABEL}
                    className={BUTTON_CHIP_GHOST}
                    onClick={clearHistoryFilters}
                    type="button"
                  >
                    <X aria-hidden="true" className="h-3 w-3" />
                    {HISTORY_CLEAR_FILTERS_BUTTON}
                  </button>
                </Tooltip>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {currentEntry ? (
        <div
          className={clsx(
            'focus-ring',
            currentStateHidden || returnNeedsAttention
              ? 'rounded-floating bg-control-fill px-2.5 py-2'
              : '!mt-0',
          )}
          data-history-current-state="true"
          tabIndex={-1}
        >
          <p className={currentStateHidden || returnNeedsAttention ? 'break-words text-[11px] font-medium text-primary' : 'sr-only'}>
            {historyCurrentStateReadout(currentIndex, currentEntry.label)}
          </p>
          {currentStateHidden ? (
            <p className="mt-1 text-[11px] leading-4 text-secondary">{HISTORY_CURRENT_STATE_HIDDEN_NOTICE}</p>
          ) : null}
          <HistoryTimelineReturnNotice
            clearsFilters={currentStateHidden}
            onDismiss={timelineReturn.dismiss}
            onShow={timelineReturn.show}
            outcome={timelineReturn.outcome}
          />
        </div>
      ) : null}
      <div
        aria-label={HISTORY_TIMELINE_LABEL}
        aria-orientation={emptyState ? undefined : 'vertical'}
        className="rounded-floating bg-control-fill pb-1"
        onBlur={(event) => {
          const nextTarget = event.relatedTarget;
          if (nextTarget instanceof Node) {
            if (!event.currentTarget.contains(nextTarget)) {
              historyTimelineBlurPendingRef.current = false;
              historyTimelineFocusKeyRef.current = null;
            }
            return;
          }

          historyTimelineBlurPendingRef.current = true;
          queueMicrotask(() => {
            const timeline = historyTimelineRef.current;
            if (!timeline?.contains(globalThis.document.activeElement)) {
              historyTimelineFocusKeyRef.current = null;
            }
            historyTimelineBlurPendingRef.current = false;
          });
        }}
        ref={historyTimelineRef}
        role={emptyState ? undefined : 'listbox'}
      >
        {emptyState ? (
          <HistoryEmptyState
            onClearSearch={clearHistoryFilters}
            state={emptyState}
          />
        ) : (
          <>
            {/* The cache lookups stay HERE, on the render path, one per rendered row in timeline
                order. `HistoryThumbnailCache.thumbnail()` mutates insertion order on read
                (historyVisuals.ts:62-69), so the least-recently-SHOWN thumbnail is the one evicted;
                hoisting these behind the row memo would silently change eviction order. Pinned by
                'keeps the thumbnail lookup on the render path so cache recency stays timeline order'. */}
            {filteredEntries.map((entry) => {
              const thumbnailKey = documentId !== null ? historyThumbnailKey(documentId, entry.command, entry.index) : '';
              return <Fragment key={thumbnailKey}>{entry.index === firstUndoneIndex ? <HistoryUndoneDivider /> : null}<HistoryRow
                annotation={withRecordingMerge(historyRowAnnotation(entry.command), recordingFolds?.merged.get(entry.index))}
                command={entry.command}
                currentIndex={currentIndex}
                focusable={entry.index === focusableHistoryIndex}
                index={entry.index}
                label={entry.label}
                onFocus={handleHistoryRowFocus}
                onKeyDown={handleHistoryRowKeyDown}
                onPreview={previewHistoryRow}
                onPreviewClear={clearHistoryPreview}
                onRequestThumbnail={requestThumbnail}
                onJump={jumpToRow}
                thumbnail={documentId !== null ? thumbnailCache.thumbnail(thumbnailKey) : null}
                thumbnailKey={thumbnailKey}
                thumbnailStatus={documentId !== null ? thumbnailCache.status(thumbnailKey) : 'placeholder'}
                timeLabel={historyStepTimeLabel(entry.command)}
              /></Fragment>;
            })}
          </>
        )}
      </div>
      {hasDocument && !filtering && entries.length === 1 ? <div className="py-2 text-[11px] leading-4 text-secondary" data-history-first-edit="true">
              <p>{FIRST_RUN_EMPTY_COPY.historyFirstEdit}</p>
              {__AGENT_RUNS__ ? <button type="button" className="btn btn-quiet focus-ring mo-press mt-2 min-h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
                onClick={() => openAskEntry(__AGENT_RUNS__)}>{FIRST_RUN_EMPTY_COPY.historyAsk}</button> : null}
            </div> : null}
      {/* With only the opening step there is nothing to count or bookmark yet, so the footer counts and the Bookmarks card wait for the first edit. */}
      {hasDocument ? (
        <div aria-label="History statistics" className="flex scroll-mb-2 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-0.5 text-[11px] text-muted" ref={historyStatsRef} role="group">
          {/* Words name the two counters ("12 undo · 3 redo"); a side with no steps is left out. */}
          {entries.length === 1 ? <span /> : <span className="whitespace-nowrap">
            {stats.undoCount > 0 ? <span title={historyFooterUndoTitle(stats.undoCount)}>
              <span className="numeric text-secondary">{stats.undoCount.toString()}</span> {HISTORY_FOOTER_UNDO_LABEL}
            </span> : null}
            {stats.undoCount > 0 && stats.redoCount > 0 ? ' · ' : null}
            {stats.redoCount > 0 ? <span title={historyFooterRedoTitle(stats.redoCount)}>
              <span className="numeric text-secondary">{stats.redoCount.toString()}</span> {HISTORY_FOOTER_REDO_LABEL}
            </span> : null}
          </span>}
          <HistoryMemoryStat meta={memoryMeta} />
          {stats.undoCount >= stats.maxDepth ? <p className="basis-full text-secondary">{historyStepLimitNote(stats.maxDepth)}</p> : null}
        </div>
      ) : null}
      {hasDocument && !(entries.length === 1 && snapshotDiscovery.bookmarks.length === 0 && !bookmarkNotice && bookmarkStorageState === 'persistent') ? (
        <HistoryBookmarks
          bookmarks={snapshotDiscovery.bookmarks}
          createDisabled={activeBookmarks.length >= MAX_HISTORY_BOOKMARKS}
          currentIndex={currentIndex}
          filtering={filtering}
          notice={bookmarkNotice}
          retainedCount={resolvedBookmarks.length}
          storageState={bookmarkStorageState}
          onCreate={openCreateBookmarkDialog}
          onDelete={removeBookmark}
          onJump={jumpToBookmark}
          onRename={openRenameBookmarkDialog}
          onReveal={showBookmarkInTimeline}
          onReview={reviewBookmarkReturn}
        />
      ) : null}
      {bookmarkReturnReview.visit ? (
        <section aria-label={HISTORY_BOOKMARK_RETURN_REVIEW_COPY.title}
          className="space-y-2 rounded-floating bg-control-fill p-2.5" data-history-return-review="true"
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
              if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
              return;
            }
            if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
              event.preventDefault(); event.stopPropagation();
              bookmarkReturnReview.close(event.target instanceof HTMLElement ? event.target : undefined);
            }
          }}>
          {bookmarkReturnReview.visit.phase === 'loading' || bookmarkReturnReview.visit.phase === 'failed' ? <p className="text-[11px] text-secondary" role="status">
            {bookmarkReturnReview.visit.phase === 'failed' ? HISTORY_BOOKMARK_RETURN_REVIEW_COPY.failed : HISTORY_BOOKMARK_RETURN_REVIEW_COPY.loading}
          </p> : BookmarkReturnReview ? <BookmarkReturnReview
            key={bookmarkReturnReview.visit.id}
            workflow={bookmarkReturnReview}
            jump={jumpToBookmark}
            timelineRef={historyTimelineRef}
            clearPreview={clearHistoryPreview}
            clearFilters={clearTimelineReturnFilters}
            filtering={filtering}
          /> : null}
          <button className="btn btn-ghost focus-ring mo-press min-h-8 rounded px-2.5 py-1 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
            onClick={event => bookmarkReturnReview.close(event.currentTarget)} type="button">{HISTORY_BOOKMARK_RETURN_REVIEW_COPY.close}</button>
        </section>
      ) : null}
      {clearHistoryWorkflow.review ? (
        <div data-history-clear-visit={clearHistoryWorkflow.focusId}>
          <HistoryClearLoadBoundary onFailure={clearHistoryWorkflow.failLoad} visit={clearHistoryWorkflow.review.visit}>
            <Suspense fallback={<DialogWait name="Clear History" shape={{ rows: 2, title: null }} onClose={() => { if (clearHistoryWorkflow.review) clearHistoryWorkflow.close(clearHistoryWorkflow.review.visit); }} />}>
              <ClearHistoryDialog workflow={clearHistoryWorkflow} onLoadClose={() => { if (clearHistoryWorkflow.review) clearHistoryWorkflow.close(clearHistoryWorkflow.review.visit); }} />
            </Suspense>
          </HistoryClearLoadBoundary>
        </div>
      ) : null}
      {clearHistoryWorkflow.loadFailure ? (
        <HistoryClearLoadFailureNotice
          focusId={clearHistoryWorkflow.focusId}
          onDismiss={clearHistoryWorkflow.dismissLoadFailure}
          visit={clearHistoryWorkflow.loadFailure.visit}
        />
      ) : null}
      <HistoryBookmarkNameDialog
        mode={bookmarkDialog?.kind ?? 'create'}
        name={bookmarkDraftName}
        onNameChange={setBookmarkDraftName}
        onOpenChange={(open) => {
          if (!open) {
            if (bookmarkDialog?.kind === 'create') snapshotWorkflow.close(bookmarkDialog.visit);
            setBookmarkDialog((current) => current === bookmarkDialog ? null : current);
          }
        }}
        onRefresh={() => {
          if (bookmarkDialog?.kind !== 'create') return;
          const refreshed = snapshotWorkflow.refresh(bookmarkDialog.visit);
          if (refreshed) setBookmarkDialog({ kind: 'create', visit: refreshed.visit });
        }}
        onChooseState={(value) => {
          if (bookmarkDialog?.kind !== 'create') return;
          snapshotWorkflow.choose(bookmarkDialog.visit, value);
        }}
        review={bookmarkDialog?.kind === 'create' ? snapshotWorkflow.review : null}
        onSubmit={submitBookmarkDialog}
        open={bookmarkDialog !== null}
      />
      {recipeWorkflow.review && !RecipeRecorder ? <p className="wait-quiet text-[11px] text-secondary" role="status">{HISTORY_RECIPE_WORKFLOW_COPY.loading}</p> : null}
      {recipeWorkflow.loadFailed ? <div className="space-y-2 rounded-floating border border-warn-border bg-warn-surface p-2.5" role="status">
        <p className="text-[11px] text-primary">{HISTORY_RECIPE_WORKFLOW_COPY.loadFailed}</p>
        <button className="focus-ring rounded bg-elevated px-2.5 py-1 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover" onClick={recipeWorkflow.dismissLoadFailure} type="button">{HISTORY_RECIPE_WORKFLOW_COPY.dismiss}</button>
      </div> : null}
      {recipeWorkflow.review && RecipeRecorder ? <RecipeRecorder workflow={recipeWorkflow} /> : null}
    </div>
  );
}

// ── 3. Snapshot and action controls ──────────────────────────────────────────

// The four bookmark toasts live in `historyPanelCopy.ts`; this module re-exports them because
// `HistoryPanel.test.tsx` and older readers import them from here.
export {
  historySnapshotCreatedToast,
  historySnapshotDeletedToast,
  historySnapshotRenamedToast,
};

function HistoryBookmarks({
  bookmarks,
  createDisabled,
  currentIndex,
  filtering,
  notice,
  retainedCount,
  storageState,
  onCreate,
  onDelete,
  onJump,
  onRename,
  onReveal,
  onReview,
}: {
  bookmarks: ResolvedHistoryBookmark[];
  createDisabled: boolean;
  currentIndex: number;
  filtering: boolean;
  notice: string | null;
  retainedCount: number;
  storageState: HistoryBookmarkStorageState;
  onCreate: () => void;
  onDelete: (bookmark: HistoryBookmark) => void;
  onJump: (bookmark: HistoryBookmark) => void;
  onRename: (bookmark: HistoryBookmark) => void;
  onReveal: (bookmark: HistoryBookmark, origin: HTMLButtonElement) => void;
  onReview: (bookmark: HistoryBookmark, origin: HTMLButtonElement) => void;
}) {
  const newestFirst = [...bookmarks].reverse();
  const roving = useRovingRows(newestFirst.map((bookmark) => bookmark.id), BOOKMARK_ROW_STOPS, { part: 'jump' });
  const createLabel = createDisabled
    ? historySnapshotLimitLabel(MAX_HISTORY_BOOKMARKS)
    : HISTORY_SNAPSHOT_CREATE_LABEL;
  const createButtonClass = clsx(
    'focus-ring inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary active:scale-[.98]',
    createDisabled && 'cursor-not-allowed opacity-dim hover:bg-transparent hover:text-secondary active:scale-100',
  );

  return (
    <section aria-describedby="history-snapshots-explainer" aria-labelledby="history-snapshots-heading" className="overflow-hidden rounded-floating bg-control-fill">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Bookmark aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" />
          <h3 className="text-[12px] font-medium text-primary" id="history-snapshots-heading">{HISTORY_BOOKMARKS_HEADING}</h3>
          <TooltipIconButton
            aria-describedby="history-snapshots-explainer"
            className="h-5 w-5 border-0 text-muted"
            data-history-bookmarks-about=""
            label={HISTORY_BOOKMARKS_ABOUT_LABEL}
            side="bottom"
            size="sm"
            tooltip={HISTORY_SNAPSHOT_EXPLAINER}
          >
            <CircleHelp aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          {retainedCount >= HISTORY_BOOKMARK_COUNT_SHOWN_FROM ? (
            <span role="group" aria-label={historySnapshotRetentionCount(retainedCount, MAX_HISTORY_BOOKMARKS)} className="numeric text-[11px] text-muted">
              {retainedCount.toString()} of {MAX_HISTORY_BOOKMARKS.toString()}
            </span>
          ) : null}
        </div>
        <Tooltip content={createLabel} side="left">
          <button
            aria-disabled={createDisabled || undefined}
            aria-label={createLabel}
            className={createButtonClass}
            data-history-snapshot-create
            onClick={() => {
              if (!createDisabled) onCreate();
            }}
            type="button"
          >
            <BookmarkPlus aria-hidden="true" className="h-3.5 w-3.5" />
            {HISTORY_BOOKMARK_NEW_BUTTON}
          </button>
        </Tooltip>
      </div>
      {/* The explainer is a "?" tooltip on screen; screen readers hear it as the section's description. */}
      <p className="sr-only" id="history-snapshots-explainer">
        {HISTORY_SNAPSHOT_EXPLAINER}
      </p>
      {filtering ? (
        <p aria-live="polite" className="px-2.5 pb-1.5 text-[11px] leading-4 text-secondary" role="status">
          {historySnapshotMatchCount(bookmarks.length, retainedCount)}
        </p>
      ) : null}
      {storageState === 'runtime-only' ? (
        <p aria-live="polite" className="border-t border-hairline px-2.5 py-1.5 text-[11px] leading-4 text-secondary" role="status">
          {HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE}
        </p>
      ) : null}
      {notice ? (
        <p aria-live="polite" className="border-t border-hairline px-2.5 py-1.5 text-[11px] leading-4 text-secondary" role="status">
          {notice}
        </p>
      ) : null}
      {bookmarks.length === 0 ? (retainedCount === 0 && !filtering ? null : (
        <div className="border-t border-hairline px-2.5 py-2 text-[11px] leading-4 text-muted">
          {retainedCount > 0 ? HISTORY_SNAPSHOT_NO_MATCHES_BODY : HISTORY_SNAPSHOT_EMPTY_BODY}
        </div>
      )) : (
        <ul aria-description="Arrow keys move between bookmarks" aria-label="Named history bookmarks" onKeyDownCapture={roving.onKeyDownCapture} className="divide-y divide-hairline border-t border-hairline pb-1">
          {newestFirst.map((bookmark) => (
            <HistoryBookmarkRow
              bookmark={bookmark}
              current={bookmark.entryIndex === currentIndex}
              key={bookmark.id}
              onDelete={onDelete}
              onJump={onJump}
              onRename={onRename}
              onReveal={onReveal}
              onReview={onReview}
              stops={{ jump: roving.stop(bookmark.id, 'jump'), menu: roving.stop(bookmark.id, 'menu') }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function HistoryBookmarkRow({
  bookmark,
  current,
  onDelete,
  onJump,
  onRename,
  onReveal,
  onReview,
  stops,
}: {
  bookmark: ResolvedHistoryBookmark;
  current: boolean;
  onDelete: (bookmark: HistoryBookmark) => void;
  onJump: (bookmark: HistoryBookmark) => void;
  onRename: (bookmark: HistoryBookmark) => void;
  onReveal: (bookmark: HistoryBookmark, origin: HTMLButtonElement) => void;
  onReview: (bookmark: HistoryBookmark, origin: HTMLButtonElement) => void;
  /** Which of the list's buttons holds its one Tab stop; without it both buttons are Tab stops. */
  stops?: { jump: RovingStopProps; menu: RovingStopProps };
}) {
  const stateLabel = historyBookmarkStateLabel(bookmark.entryIndex, bookmark.targetLabel);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pendingActionRef = useRef<'reveal' | 'review' | 'rename' | 'delete' | null>(null);
  const actionsLabel = `More actions for bookmark ${bookmark.name}`;

  return (
    <li
      className={clsx(
        'flex min-w-0 items-center transition-colors duration-150 ease-pro',
        current && 'bg-accent-surface shadow-[inset_2px_0_0_var(--accent)]',
      )}
    >
      <Tooltip content={current ? HISTORY_BOOKMARK_CURRENT_TOOLTIP : historyBookmarkJumpTooltip(stateLabel)} side="left">
        <button
          aria-current={current ? 'step' : undefined}
          aria-label={historyBookmarkJumpLabel(current, bookmark.name, stateLabel)}
          className={clsx(
            'focus-ring flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-hover',
            current ? 'text-primary' : 'text-secondary hover:text-primary',
          )}
          data-history-snapshot-id={bookmark.id}
          onClick={() => onJump(bookmark)}
          type="button"
          {...stops?.jump}
        >
          <Bookmark aria-hidden="true" className={clsx('h-3.5 w-3.5 shrink-0', current ? 'fill-accent text-accent' : 'text-muted')} />
          <span className="min-w-0 flex-1">
            <span className={clsx('block truncate text-[12px] leading-4', current ? 'font-medium text-primary' : 'text-primary')}>{bookmark.name}</span>
            <span className={clsx('block truncate text-[11px] leading-4', current ? 'text-secondary' : 'text-muted')}>{stateLabel}</span>
          </span>
          {current ? <span className="sr-only">{HISTORY_BOOKMARK_CURRENT_BADGE}</span> : null}
        </button>
      </Tooltip>
      <DropdownMenu.Root>
        <Tooltip content={actionsLabel} side="left">
          <DropdownMenu.Trigger asChild>
            <button
              aria-label={actionsLabel}
              className={`${BUTTON_ICON} mr-1`}
              data-history-snapshot-reveal-id={bookmark.id}
              onKeyDown={imeSafeActivation}
              ref={menuTriggerRef}
              type="button"
              {...stops?.menu}
            >
              <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
            </button>
          </DropdownMenu.Trigger>
        </Tooltip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            {...MENU_PLACEMENT}
            className={'min-w-[200px] ' + MENU_SURFACE_CLASS}
            data-gimpshop-focus-layer="true"
            onCloseAutoFocus={(event) => {
              const pending = pendingActionRef.current;
              if (!pending) return;
              pendingActionRef.current = null;
              const trigger = menuTriggerRef.current;
              if (!trigger?.isConnected) return;
              // Run reveal/review/rename/delete once the menu has released aria-hidden on the
              // panel and without Radix pulling focus back onto the trigger over a focused row.
              event.preventDefault();
              if (pending === 'reveal') {
                // Restore focus to the trigger first so a refused reveal leaves focus on the trigger
                // rather than document.body; a successful reveal moves focus onto the timeline row.
                trigger.focus({ preventScroll: true });
                onReveal(bookmark, trigger);
                return;
              }
              if (pending === 'review') {
                trigger.focus({ preventScroll: true });
                onReview(bookmark, trigger);
                return;
              }
              if (pending === 'rename') {
                trigger.focus({ preventScroll: true });
                onRename(bookmark);
                return;
              }
              onDelete(bookmark);
            }}
            sideOffset={4}
          >
            <DropdownMenu.Item
              aria-label={historySnapshotRevealLabel(bookmark.name)}
              className={HISTORY_MENU_ITEM_CLASS}
              onKeyDown={imeSafeActivation}
              onSelect={() => { pendingActionRef.current = 'reveal'; }}
              title={historySnapshotRevealTooltip(bookmark.name)}
            >
              <LocateFixed aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span>{HISTORY_SNAPSHOT_SHOW_STATE_LABEL}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              aria-label={historyBookmarkReturnReviewLabel(bookmark.name)}
              className={HISTORY_MENU_ITEM_CLASS}
              onKeyDown={imeSafeActivation}
              onSelect={() => { pendingActionRef.current = 'review'; }}
            >
              <HistoryPanelIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span>{HISTORY_BOOKMARK_RETURN_REVIEW_COPY.launch}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              aria-label={historyBookmarkRenameLabel(bookmark.name)}
              className={HISTORY_MENU_ITEM_CLASS}
              onKeyDown={imeSafeActivation}
              onSelect={() => { pendingActionRef.current = 'rename'; }}
            >
              <Pencil aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span>Rename…</span>
            </DropdownMenu.Item>
            <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
            <DropdownMenu.Item
              aria-label={historyBookmarkDeleteLabel(bookmark.name)}
              className={`${MENU_ROW_DANGER_CLASS} ${MENU_ROW_ICON_CLASS}`}
              onKeyDown={imeSafeActivation}
              onSelect={() => { pendingActionRef.current = 'delete'; }}
            >
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Delete</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </li>
  );
}

/** Enter or Space that only confirms an IME composition must not also press the button or menu item. */
function imeSafeActivation(event: KeyboardEvent<HTMLElement>) {
  if ((event.key === 'Enter' || event.key === ' ')
    && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
}

function HistoryBookmarkNameDialog({
  mode,
  name,
  onNameChange,
  onOpenChange,
  onChooseState,
  onRefresh,
  onSubmit,
  open,
  review,
}: {
  mode: 'create' | 'rename';
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onChooseState: (value: string) => void;
  onRefresh: () => void;
  onSubmit: () => void;
  open: boolean;
  review: HistorySnapshotReview | null;
}) {
  const normalizedName = normalizeHistoryBookmarkName(name);
  const creating = mode === 'create';
  const composingRef = useRef(false);
  const nameInputId = useId();
  const canSubmit = Boolean(normalizedName) && (!creating || review?.phase === 'reviewed');
  const statusNotice = review?.phase === 'stale' ? HISTORY_SNAPSHOT_REVIEW_STALE_NOTICE
    : review?.phase === 'retired' ? HISTORY_SNAPSHOT_REVIEW_RETIRED_NOTICE
      : review?.phase === 'missing' ? HISTORY_SNAPSHOT_TARGET_MISSING_NOTICE : null;

  useEffect(() => { composingRef.current = false; }, [open]);

  const footer = (
    <div className="flex w-full flex-wrap items-center gap-2">
      {creating ? (
        <div className="mr-auto">
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            disabled={!review || review.phase === 'retired'}
            onClick={() => { if (!composingRef.current) onRefresh(); }}
            type="button"
          >
            {HISTORY_SNAPSHOT_REFRESH_LABEL}
          </button>
        </div>
      ) : null}
      <div className="ml-auto flex items-center gap-2">
        <button
          className={DIALOG_CANCEL_BUTTON_CLASS}
          onClick={() => onOpenChange(false)}
          type="button"
        >
          {HISTORY_BOOKMARK_CANCEL}
        </button>
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          disabled={!canSubmit}
          onClick={() => { if (canSubmit && !composingRef.current) onSubmit(); }}
          type="button"
        >
          {creating ? HISTORY_BOOKMARK_CREATE_SUBMIT : HISTORY_BOOKMARK_RENAME_SUBMIT}
        </button>
      </div>
    </div>
  );

  return (
    <Dialog
      footer={footer}
      icon={creating ? BookmarkPlus : Pencil}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={creating ? HISTORY_SNAPSHOT_CHOICE_BOUNDARY : undefined}
      title={creating ? HISTORY_BOOKMARK_CREATE_TITLE : HISTORY_BOOKMARK_RENAME_TITLE}
      tone="tool"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canSubmit && !composingRef.current) {
            onSubmit();
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          if (event.nativeEvent.isComposing || composingRef.current
            || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
            event.preventDefault();
            return;
          }
          if (event.target instanceof HTMLInputElement) {
            event.preventDefault();
            if (canSubmit) onSubmit();
          }
        }}
      >
        <div className="space-y-1.5">
          <label className={`block ${DIALOG_SECTION_LABEL_CLASS}`} htmlFor={nameInputId}>
            {HISTORY_BOOKMARK_NAME_HEADING}
          </label>
          <input
            aria-label={HISTORY_BOOKMARK_NAME_INPUT_LABEL}
            autoFocus
            className={TEXT_FIELD_CLASS.dialog}
            id={nameInputId}
            maxLength={MAX_HISTORY_BOOKMARK_NAME_LENGTH}
            onChange={(event) => onNameChange(event.currentTarget.value)}
            onCompositionStart={() => { composingRef.current = true; }}
            onCompositionEnd={() => { composingRef.current = false; }}
            value={name}
          />
        </div>
        {creating && review ? (
          <div className="space-y-2">
            <span className={`block ${DIALOG_SECTION_LABEL_CLASS}`}>{HISTORY_SNAPSHOT_STATE_HEADING}</span>
            <Select
              className="w-full [@media(pointer:coarse)]:h-11"
              disabled={review.phase === 'stale' || review.phase === 'retired'}
              label={HISTORY_SNAPSHOT_STATE_LABEL}
              onChange={(value) => { if (!composingRef.current) onChooseState(value); }}
              options={review.value ? review.options : [
                { value: 'choose-state', label: HISTORY_SNAPSHOT_CHOOSE_STATE_LABEL }, ...review.options,
              ]}
              value={review.value || 'choose-state'}
            />
            <p
              aria-live="polite"
              className={statusNotice ? 'rounded-floating border border-warn-border bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary' : 'sr-only'}
              role="status"
            >
              {statusNotice}
            </p>
          </div>
        ) : null}
        <DialogDetails summary="Details">
          <p className="rounded-floating bg-control-fill px-3 py-2 text-[12px] leading-5 text-secondary">
            {HISTORY_SNAPSHOT_BOUNDARY}
          </p>
        </DialogDetails>
      </form>
    </Dialog>
  );
}

function HistoryEmptyState({
  onClearSearch,
  state,
}: {
  onClearSearch: (event: MouseEvent<HTMLButtonElement>) => void;
  state: HistoryPanelEmptyState;
}) {
  return (
    <DockPanelEmpty
      action={state.kind === 'clear-search' ? (
        <button
          className="btn btn-quiet focus-ring mo-press h-7 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          onClick={onClearSearch}
          type="button"
        >
          Clear Search
        </button>
      ) : undefined}
      body={state.body}
      spot={state.kind === 'clear-search' ? 'searchMiss' : 'historySteps'}
      title={state.title}
    />
  );
}

function HistoryActionButton({
  buttonRef,
  disabled,
  icon: Icon,
  keepsCanvasFocus = false,
  meta,
  onClick,
}: {
  buttonRef?: RefObject<HTMLButtonElement>;
  disabled: boolean;
  /** While a draft is open: a click leaves the caret in the text, so typing goes on where it stopped. */
  keepsCanvasFocus?: boolean;
  icon: LucideIcon;
  meta: HistoryPanelActionMeta;
  onClick: () => void;
}) {
  const actionClassName = clsx(
    HISTORY_SMALL_ACTION_CLASS,
    disabled && 'cursor-not-allowed opacity-dim hover:bg-transparent hover:text-secondary active:scale-100',
  );

  return (
    <Tooltip content={meta.tooltip} side="bottom">
      <button
        aria-disabled={disabled || undefined}
        aria-label={meta.ariaLabel}
        className={actionClassName}
        onClick={() => {
          if (!disabled) onClick();
        }}
        onMouseDown={keepsCanvasFocus ? (event) => event.preventDefault() : undefined}
        ref={buttonRef}
        type="button"
      >
        <Icon aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
    </Tooltip>
  );
}

/**
 * Reveals search and the kind chips on a short timeline. Closing it clears the search and the kind
 * filter, so a hidden box never narrows the timeline.
 */
function HistoryFindToggle({
  buttonRef,
  controls,
  disabled,
  disabledTooltip,
  expanded,
  onToggle,
}: {
  buttonRef: RefObject<HTMLButtonElement>;
  controls: string;
  disabled: boolean;
  disabledTooltip: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <Tooltip
      content={disabled ? disabledTooltip : expanded ? HISTORY_FIND_CLOSE_TOOLTIP : HISTORY_FIND_OPEN_TOOLTIP}
      side="bottom"
    >
      <button
        aria-controls={expanded ? controls : undefined}
        aria-disabled={disabled || undefined}
        aria-expanded={expanded}
        aria-label={HISTORY_FIND_LABEL}
        className={clsx(
          HISTORY_SMALL_ACTION_CLASS,
          expanded && 'bg-accent-surface text-primary',
          disabled && 'cursor-not-allowed opacity-dim hover:bg-transparent hover:text-secondary active:scale-100',
        )}
        onClick={() => {
          if (!disabled) onToggle();
        }}
        ref={buttonRef}
        type="button"
      >
        <Search aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
    </Tooltip>
  );
}

function HistoryMemoryStat({ meta }: { meta: HistoryMemoryUsageMeta }) {
  // Not a focus stop: the figure is on the line itself. The limit, and the share while it is still
  // small, are left to the native title (the same words as the accessible name), so the line stays
  // "Memory 366 KB" beside the counters in a 288 px dock. The byte figure never shrinks: it is what
  // explains why history was trimmed.
  return (
    <>
      <span aria-label={meta.ariaLabel} className="shrink-0 whitespace-nowrap px-0.5" role="group" title={meta.ariaLabel}>
        Memory <span className="numeric text-secondary">{meta.retainedLabel}</span>
        {meta.percent >= HISTORY_MEMORY_SHARE_SHOWN_FROM ? <>{' · '}<span className="numeric text-secondary">{meta.percentLabel}</span></> : null}
      </span>
      {meta.releaseWarning ? <p className="basis-full text-secondary">{meta.releaseWarning}</p> : null}
    </>
  );
}

// ── 4. Timeline rows and visuals ─────────────────────────────────────────────

interface HistoryRowProps {
  /** Supplied by the installed slot as data; `null` is the shipped default. */
  annotation: HistoryRowAnnotationV1 | null;
  command: Command | null;
  currentIndex: number;
  focusable: boolean;
  index: number;
  label: string;
  onJump: (index: number) => void;
  onFocus: (index: number, key: string) => void;
  onKeyDown: (index: number, event: KeyboardEvent<HTMLButtonElement>) => void;
  onPreview: (index: number, key: string, label: string) => void;
  onPreviewClear: () => void;
  onRequestThumbnail: (index: number, key: string) => void;
  thumbnail: { dataUrl: string } | null;
  thumbnailKey: string;
  thumbnailStatus: HistoryThumbnailStatus;
  /** When the step first showed up in this session; null for the opening state. */
  timeLabel?: string | null;
}

function HistoryRowBase({
  annotation,
  command,
  currentIndex,
  focusable,
  index,
  label,
  onJump,
  onFocus,
  onKeyDown,
  onPreview,
  onPreviewClear,
  onRequestThumbnail,
  thumbnail,
  thumbnailKey,
  thumbnailStatus,
  timeLabel = null,
}: HistoryRowProps) {
  const ask = isAskStepLabel(label);
  const Icon = ask ? Sparkles : iconComponentForHistoryIcon(historyIconForCommand(command));
  const phase = historyEntryPhase(index, currentIndex);
  const actionLabel = historyEntryActionLabel(index, currentIndex);
  const current = phase === 'current';
  const hoveredRef = useRef(false);
  const keyboardPreviewRef = useRef(false);
  const previewActiveRef = useRef(false);
  const activate = () => {
    previewActiveRef.current = true;
    onRequestThumbnail(index, thumbnailKey);
    onPreview(index, thumbnailKey, label);
  };
  const deactivate = () => {
    if (!hoveredRef.current && !keyboardPreviewRef.current && previewActiveRef.current) {
      previewActiveRef.current = false;
      onPreviewClear();
    }
  };

  return (
    <Tooltip
      content={historyTimelineRowTooltip(index, (command && historyCommandTitle(command)) ?? label, actionLabel)
        + (timeLabel ? ' · ' + timeLabel : '')}
      side="left"
    >
      <button
        aria-current={current ? 'step' : undefined}
        aria-label={actionLabel + ': ' + label + (annotation ? '. ' + annotation.accessibleSuffix : '')}
        aria-selected={current}
        className={clsx(
          'focus-ring relative flex min-h-10 w-full items-center gap-2 px-2.5 text-left [@media(pointer:coarse)]:min-h-11',
          'transition-[background-color,color,opacity] duration-150 ease-pro motion-reduce:transition-none hover:bg-control-fill-hover hover:text-primary',
          current ? 'bg-accent-surface text-primary' : 'text-secondary',
          // Undone steps recede but stay readable; hover or focus brings one back to full strength.
          phase === 'future' && 'opacity-70 hover:opacity-100 focus-visible:opacity-100',
        )}
        data-history-index={index}
        data-history-phase={phase}
        data-history-key={thumbnailKey}
        onBlur={() => {
          keyboardPreviewRef.current = false;
          deactivate();
        }}
        onClick={() => onJump(index)}
        onFocus={() => onFocus(index, thumbnailKey)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            keyboardPreviewRef.current = true;
            activate();
            onJump(index);
            return;
          }
          onKeyDown(index, event);
        }}
        onKeyUp={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            keyboardPreviewRef.current = false;
            deactivate();
          }
        }}
        onMouseEnter={() => {
          hoveredRef.current = true;
          activate();
        }}
        onMouseLeave={() => {
          hoveredRef.current = false;
          deactivate();
        }}
        role="option"
        tabIndex={focusable ? 0 : -1}
        type="button"
      >
        {current ? (
          <span
            aria-hidden="true"
            className="absolute inset-y-1 left-0 w-[3px] rounded-r-full bg-accent"
            data-history-current-bar=""
          />
        ) : null}
        {/* The step number belongs to the row it numbers. On the current row it stays `text-primary`
            so it always clears AA contrast on `bg-accent-surface` (and never uses muted prose on
            elevated/active surfaces). */}
        <span className={clsx('numeric w-5 shrink-0 text-right text-[11px]', current ? 'font-medium text-primary' : 'text-muted')}>{index + 2}</span>
        <HistoryThumbnail thumbnail={thumbnail} status={thumbnailStatus} />
        <Icon
          aria-hidden="true"
          className={clsx('h-3.5 w-3.5 shrink-0', current ? 'text-accent' : 'text-muted')}
          data-history-ask-step={ask ? '' : undefined}
        />
        <span className={clsx('min-w-0 flex-1 truncate text-[12px]', current && 'font-medium')}>{label}</span>
        {annotation ? (
          <span
            aria-hidden="true"
            className="shrink-0 rounded border border-hairline bg-control-fill px-1 text-[11px] uppercase tracking-wide text-muted"
            data-history-row-annotation="true"
          >
            {annotation.badge}
          </span>
        ) : null}
        <HistoryPhaseBadge phase={phase} />
      </button>
    </Tooltip>
  );
}

export function historyRowPropsAreEqual(previous: HistoryRowProps, next: HistoryRowProps): boolean {
  // Annotation producers may return equal new objects. Compare their displayed
  // values so row memoization does not depend on annotation object identity.
  if (previous.annotation?.badge !== next.annotation?.badge) return false;
  if (previous.annotation?.accessibleSuffix !== next.annotation?.accessibleSuffix) return false;
  return previous.command === next.command
    && previous.currentIndex === next.currentIndex   // phase: aria-current / aria-selected / opacity
    && previous.focusable === next.focusable
    && previous.index === next.index
    && previous.label === next.label
    && previous.thumbnail === next.thumbnail
    && previous.thumbnailKey === next.thumbnailKey
    && previous.thumbnailStatus === next.thumbnailStatus
    && (previous.timeLabel ?? null) === (next.timeLabel ?? null)
    && previous.onJump === next.onJump
    && previous.onFocus === next.onFocus
    && previous.onKeyDown === next.onKeyDown
    && previous.onPreview === next.onPreview
    && previous.onPreviewClear === next.onPreviewClear
    && previous.onRequestThumbnail === next.onRequestThumbnail;
}

export const HistoryRow = memo(HistoryRowBase, historyRowPropsAreEqual);

function HistoryThumbnail({ thumbnail, status }: { thumbnail: { dataUrl: string } | null; status: HistoryThumbnailStatus }) {
  if (thumbnail) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className="h-7 w-9 shrink-0 rounded bg-canvas object-cover"
        src={thumbnail.dataUrl}
      />
    );
  }

  return (
    <span
      aria-label={status === 'unavailable' ? HISTORY_THUMBNAIL_UNAVAILABLE_LABEL : HISTORY_THUMBNAIL_PLACEHOLDER_LABEL}
      className="relative h-7 w-9 shrink-0 overflow-hidden rounded bg-panel-raised [:root[data-theme=light]_&]:bg-control-fill"
      data-history-thumbnail-status={status}
      role="img"
    >
      {status === 'pending' ? <span className="wait-quiet absolute inset-0"><SkeletonSheen /></span> : null}
    </span>
  );
}

function HistoryPhaseBadge({ phase }: { phase: HistoryEntryPhase }) {
  if (phase === 'current') {
    return (
      <span className="inline-flex shrink-0 items-center text-accent" data-history-phase-badge="current">
        <span className="sr-only">Current</span>
      </span>
    );
  }

  // A past row says "Undo" through its order and its accessible name; a pill on
  // every row only took width from the label.
  if (phase === 'past') return null;

  return (
    <span className="sr-only" data-history-phase-badge="future">Redo</span>
  );
}

/** Said once above the undone steps instead of an arrow on each. Hidden from screen readers: each row's name says "Redo to this step". */
function HistoryUndoneDivider() {
  return (
    <div aria-hidden="true" className="mt-1 truncate border-t border-hairline px-2.5 pb-1 pt-1.5 text-[11px] leading-4 text-muted" data-history-undone-divider="" title={HISTORY_UNDONE_DIVIDER}>
      {HISTORY_UNDONE_DIVIDER}
    </div>
  );
}

/** Every Keep from Ask is named "Ask: …" (askDraftBarCopy, generalImageCanvasHost); its guessed kind would hide who made it. */
function isAskStepLabel(label: string): boolean {
  return /^ask: /i.test(label);
}

function iconComponentForHistoryIcon(icon: HistoryIcon): LucideIcon {
  if (icon === 'brush') {
    return Brush;
  }

  if (icon === 'fill') {
    return PaintBucket;
  }

  if (icon === 'layer') {
    return Layers;
  }

  // The Layers panel's add-mask button; the Eraser's glyph made a mask step read as an erase.
  if (icon === 'mask') {
    return SquareDashed;
  }

  if (icon === 'adjustment') {
    return SlidersHorizontal;
  }

  if (icon === 'selection') {
    return MousePointerSquareDashed;
  }

  if (icon === 'transform') {
    return Move;
  }

  if (icon === 'file') {
    return FileText;
  }

  // Not an arrow: beside the Undo button, a counter-clockwise arrow on a row reads as a control.
  return Pencil;
}
