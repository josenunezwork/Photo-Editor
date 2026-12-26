/**
 * Stacked grid view for "View -> Group similar shots".
 *
 * Renders similar shots of the same moment as stacked cards with their shot
 * count and honest best-shot reason, lets the person open any stack into the
 * side-by-side synced pan/zoom comparison overlay, supports project sorting,
 * filtering, selection, search-hit reveal, and row windowing for large sets,
 * and offers "Keep the best of each" with one atomic Undo while leaving
 * hand-picked and hand-rated photos untouched.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Check, Layers } from 'lucide-react';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useProjectSteps } from '@/state/projectUndoStack';
import { Checkbox, Tooltip } from '@/ui/primitives';
import { documentFlag, documentRating } from '@/ui/projects/browserModel';
import { flagBadge, ratingLabel } from '@/ui/projects/detailModel';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { ProjectFlagBadge, rejectDimClass } from '@/ui/projects/ProjectFlagBadge';
import { ProjectGridThumbnail } from '@/ui/projects/ProjectGridThumbnail';
import { ProjectUndoButton } from '@/ui/projects/ProjectUndoButton';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import { bestShotReasonLabel, SIMILAR_SHOT_COPY as COPY } from './similarShotCopy';
import { commitSimilarShotFlags } from './similarShotFlags';
import {
  isHandChosenOrRated,
  planKeepBestOfEachFlags,
  planKeepOneInStackFlags,
  type SimilarShotStack,
} from './similarShotGrouping';
import { SimilarStackReview } from './SimilarStackReview';
import { useSimilarShots } from './useSimilarShots';

export interface ProjectSimilarShotsTurn {
  readonly current: () => boolean;
  readonly finish: () => void;
}

export interface ProjectSimilarShotsGridProps {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly photos: readonly LibraryDocumentRef[];
  readonly projectPhotos: readonly LibraryDocumentRef[];
  readonly selectedIds: ReadonlySet<string>;
  readonly selectionMode: boolean;
  readonly searchHitRefId: string | null;
  readonly tileSize: { readonly width: number; readonly height: number };
  readonly square: boolean;
  readonly working: boolean;
  readonly reserveTurn: () => ProjectSimilarShotsTurn | null;
  readonly onLoadClose: () => void;
  readonly onActivatePhoto: (
    photo: LibraryDocumentRef,
    event: MouseEvent<HTMLButtonElement>,
    orderedPhotos: readonly LibraryDocumentRef[],
  ) => void;
  readonly onToggleCheckPhoto: (
    photo: LibraryDocumentRef,
    extendRange: boolean,
    orderedPhotos: readonly LibraryDocumentRef[],
  ) => void;
  readonly onSelectGroup: (photos: readonly LibraryDocumentRef[], selected: boolean) => void;
  readonly onOpenPhoto: (photo: LibraryDocumentRef, opener: HTMLButtonElement) => void;
  readonly onQuickLookPhoto: (photo: LibraryDocumentRef) => void;
  readonly onFlagPhoto: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => void;
  readonly onSingleFlagPhoto: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => void;
  readonly onUndo: (change?: ProjectChange) => Promise<boolean> | boolean | void;
  readonly onRedo: () => Promise<boolean> | boolean | void;
  readonly onUndoFocusLost: () => void;
  readonly onOrderChange?: (photos: readonly LibraryDocumentRef[] | null) => void;
  readonly onLayoutReady?: () => void;
}

const WINDOWING_THRESHOLD = 48;
const WINDOW_OVERSCAN_ROWS = 2;

function findScrollAncestor(node: HTMLElement | null): HTMLElement | null {
  let cur = node?.parentElement ?? null;
  while (cur) {
    const style = window.getComputedStyle(cur);
    if (/(auto|scroll)/.test(style.overflowY)) return cur;
    cur = cur.parentElement;
  }
  return null;
}

/**
 * Lightweight row windowing so large projects (e.g. 400 ungrouped singles) mount
 * only visible rows + overscan instead of hundreds of thumbnails simultaneously.
 */
function WindowedTileGrid<T>({
  items,
  tileSize,
  square,
  gap,
  footerHeight,
  ariaLabel,
  dataAttr,
  revealIndex,
  renderItem,
}: {
  readonly items: readonly T[];
  readonly tileSize: { readonly width: number; readonly height: number };
  readonly square: boolean;
  readonly gap: number;
  readonly footerHeight: number;
  readonly ariaLabel: string;
  readonly dataAttr?: Record<string, string>;
  readonly revealIndex: number | null;
  readonly renderItem: (item: T, index: number) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState({ width: 0, scrollTop: 0, viewportHeight: 900, containerTop: 0 });
  const shouldWindow = items.length > WINDOWING_THRESHOLD;

  useLayoutEffect(() => {
    const node = containerRef.current;
    if (!node || !shouldWindow) return;
    const scroller = findScrollAncestor(node);

    const measure = () => {
      const rect = node.getBoundingClientRect();
      const scrollerRect = scroller ? scroller.getBoundingClientRect() : { top: 0, height: window.innerHeight };
      const scrollTop = scroller ? scroller.scrollTop : window.scrollY;
      const containerTop = rect.top - scrollerRect.top + scrollTop;
      setMetrics(prev =>
        Math.abs(prev.width - rect.width) < 1
        && Math.abs(prev.scrollTop - scrollTop) < 8
        && Math.abs(prev.viewportHeight - scrollerRect.height) < 1
        && Math.abs(prev.containerTop - containerTop) < 8
          ? prev
          : { width: rect.width, scrollTop, viewportHeight: scrollerRect.height, containerTop },
      );
    };

    measure();
    const scrollTarget: EventTarget = scroller ?? window;
    scrollTarget.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(node);
    if (scroller) ro?.observe(scroller);
    return () => {
      scrollTarget.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [shouldWindow]);

  const effectiveWidth = metrics.width > 0 ? metrics.width : tileSize.width * 4;
  const columns = Math.max(1, Math.floor((effectiveWidth + gap) / (tileSize.width + gap)));
  const colWidth = (effectiveWidth - gap * (columns - 1)) / columns;
  const rowHeight = (square ? colWidth : tileSize.height) + footerHeight + gap;
  const totalRows = Math.ceil(items.length / columns);

  useEffect(() => {
    if (revealIndex === null || revealIndex < 0 || revealIndex >= items.length) return;
    const node = containerRef.current;
    if (!node) return;
    if (!shouldWindow) return;
    const row = Math.floor(revealIndex / columns);
    const scroller = findScrollAncestor(node);
    const targetTop = Math.max(0, metrics.containerTop + row * rowHeight - metrics.viewportHeight * 0.35);
    if (scroller) scroller.scrollTo({ top: targetTop, behavior: 'auto' });
    else window.scrollTo({ top: targetTop, behavior: 'auto' });
  }, [columns, items.length, metrics.containerTop, metrics.viewportHeight, revealIndex, rowHeight, shouldWindow]);

  const gridColumns = `repeat(auto-fill, minmax(${tileSize.width}px, 1fr))`;

  if (!shouldWindow) {
    return (
      <div
        aria-label={ariaLabel}
        className="grid items-start"
        ref={containerRef}
        role="group"
        style={{ gridTemplateColumns: gridColumns, gap }}
        {...dataAttr}
      >
        {items.map((item, idx) => renderItem(item, idx))}
      </div>
    );
  }

  const relTop = Math.max(0, metrics.scrollTop - metrics.containerTop);
  const startRow = Math.max(0, Math.floor(relTop / rowHeight) - WINDOW_OVERSCAN_ROWS);
  const endRow = Math.min(totalRows - 1, Math.ceil((relTop + metrics.viewportHeight) / rowHeight) + WINDOW_OVERSCAN_ROWS);
  const startIdx = startRow * columns;
  const endIdx = Math.min(items.length, (endRow + 1) * columns);
  const padTop = startRow * rowHeight;
  const padBottom = Math.max(0, (totalRows - 1 - endRow) * rowHeight);

  return (
    <div ref={containerRef} style={{ paddingTop: padTop, paddingBottom: padBottom }}>
      <div
        aria-label={ariaLabel}
        className="grid items-start"
        role="group"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap }}
        {...dataAttr}
      >
        {items.slice(startIdx, endIdx).map((item, offset) => renderItem(item, startIdx + offset))}
      </div>
    </div>
  );
}

export function ProjectSimilarShotsGrid({
  projectId,
  projectCreatedAt,
  photos,
  projectPhotos,
  selectedIds,
  selectionMode,
  searchHitRefId,
  tileSize,
  square,
  working,
  reserveTurn,
  onLoadClose,
  onActivatePhoto,
  onToggleCheckPhoto,
  onSelectGroup,
  onOpenPhoto,
  onQuickLookPhoto,
  onFlagPhoto,
  onSingleFlagPhoto,
  onUndo,
  onRedo,
  onUndoFocusLost,
  onOrderChange,
  onLayoutReady,
}: ProjectSimilarShotsGridProps) {
  const { phase, done, total, grouping, fullGrouping, cancel, retry } = useSimilarShots(
    projectId,
    projectCreatedAt,
    projectPhotos,
    photos,
  );
  const [openStackIndex, setOpenStackIndex] = useState<number | null>(null);
  const [savingFlags, setSavingFlags] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{ readonly error: boolean; readonly message: string } | null>(null);
  const [lastChange, setLastChange] = useState<ProjectChange | null>(null);
  const [reviewUndoDepth, setReviewUndoDepth] = useState(0);
  const [reviewRedoDepth, setReviewRedoDepth] = useState(0);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  /** Unrated picks made by K / "Keep the best of each" in this visit so changing your mind with K sets the prior pick aside. */
  const sessionKeptIdsRef = useRef<Set<string>>(new Set());

  const steps = useProjectSteps(projectId, projectCreatedAt);
  const newestChange = steps.undo;
  const undoable = lastChange !== null && newestChange === lastChange ? lastChange : null;
  const canUndoInReview = reviewUndoDepth > 0 && steps.undo !== null && !steps.stuck;
  const canRedoInReview = reviewRedoDepth > 0 && steps.redo !== null;

  const documentsById = useMemo(
    () => new Map(projectPhotos.map(photo => [photo.id, photo])),
    [projectPhotos],
  );

  const fullStacksById = useMemo(
    () => new Map(fullGrouping.stacks.map(stack => [stack.id, stack])),
    [fullGrouping.stacks],
  );

  // Ordered flat photo list for Cull, selection ranges, and Save & Next.
  const orderedPhotos = useMemo(() => {
    const out: LibraryDocumentRef[] = [];
    for (const stack of grouping.stacks) {
      for (const shot of stack.shots) {
        const ref = documentsById.get(shot.id);
        if (ref) out.push(ref);
      }
    }
    for (const id of grouping.singles) {
      const ref = documentsById.get(id);
      if (ref) out.push(ref);
    }
    return out;
  }, [documentsById, grouping]);

  useEffect(() => {
    onOrderChange?.(orderedPhotos);
    return () => onOrderChange?.(null);
  }, [onOrderChange, orderedPhotos]);

  useEffect(() => {
    if (phase === 'ready') onLayoutReady?.();
  }, [onLayoutReady, phase]);

  useEffect(() => {
    setOpenStackIndex(null);
    setStatusNotice(null);
    setLastChange(null);
    setReviewUndoDepth(0);
    setReviewRedoDepth(0);
    sessionKeptIdsRef.current.clear();
  }, [projectId]);

  // Search-hit reveal: scroll the matching stack card or single tile into view.
  const revealTargets = useMemo(() => {
    if (!searchHitRefId || phase !== 'ready') return { stackIdx: null as number | null, singleIdx: null as number | null };
    const stackIdx = grouping.stacks.findIndex(stack => stack.shots.some(shot => shot.id === searchHitRefId));
    if (stackIdx >= 0) return { stackIdx, singleIdx: null };
    const singleIdx = grouping.singles.indexOf(searchHitRefId);
    if (singleIdx >= 0) return { stackIdx: null, singleIdx };
    return { stackIdx: null, singleIdx: null };
  }, [grouping.singles, grouping.stacks, phase, searchHitRefId]);

  useEffect(() => {
    if (!searchHitRefId || phase !== 'ready') return;
    const frame = window.requestAnimationFrame(() => {
      const tile = window.document.querySelector(`[data-project-doc-tile="${searchHitRefId}"]`);
      if (tile) {
        tile.scrollIntoView({ block: 'center' });
        return;
      }
      const stack = grouping.stacks[revealTargets.stackIdx ?? -1];
      if (stack) {
        const card = window.document.querySelector(`[data-similar-stack-card="${CSS.escape(stack.id)}"]`);
        card?.scrollIntoView({ block: 'center' });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [grouping.stacks, phase, revealTargets.stackIdx, searchHitRefId]);

  const stackedPhotoCount = useMemo(
    () => grouping.stacks.reduce((sum, s) => sum + s.shots.length, 0),
    [grouping.stacks],
  );

  // Evaluate Keep-best protection against FULL unfiltered stacks so active filters never break hand-pick protection.
  const keepBestPlan = useMemo(
    () => planKeepBestOfEachFlags(grouping.stacks, documentsById, fullStacksById),
    [documentsById, fullStacksById, grouping.stacks],
  );

  const handleKeepBestOfEach = useCallback(async () => {
    if (working || savingFlags || phase !== 'ready') return;
    if (keepBestPlan.decisions.length === 0) {
      setStatusNotice({ error: false, message: COPY.keepBestNothingToChange });
      return;
    }
    const turn = reserveTurn();
    if (!turn) return;
    setSavingFlags(true);
    try {
      const result = await commitSimilarShotFlags(
        { id: projectId, createdAt: projectCreatedAt },
        keepBestPlan.decisions,
        { protectAllManual: true },
      );
      if (!turn.current()) return;
      if (result.status === 'changed' && result.change) {
        for (const entry of result.change.changes) {
          if (entry.after === 'pick') sessionKeptIdsRef.current.add(entry.id);
        }
        setLastChange(result.change);
        setStatusNotice({
          error: false,
          message: COPY.keepBestDone(
            keepBestPlan.stacksAffected,
            result.picked,
            result.rejected,
            keepBestPlan.skippedManualStacks,
          ),
        });
      } else if (result.status === 'unchanged') {
        setStatusNotice({ error: false, message: COPY.keepBestNothingToChange });
      } else {
        setStatusNotice({ error: true, message: COPY.flagWriteFailed });
      }
    } catch {
      if (turn.current()) setStatusNotice({ error: true, message: COPY.flagWriteFailed });
    } finally {
      setSavingFlags(false);
      turn.finish();
    }
  }, [keepBestPlan, phase, projectCreatedAt, projectId, reserveTurn, savingFlags, working]);

  const handleKeepOneInStack = useCallback(async (stack: SimilarShotStack, keepId: string) => {
    if (working || savingFlags) return;
    const replaceable = sessionKeptIdsRef.current;
    const plan = planKeepOneInStackFlags(stack, keepId, documentsById, replaceable);
    const keeper = documentsById.get(keepId);
    if (!keeper || plan.decisions.length === 0) return;

    const turn = reserveTurn();
    if (!turn) return;
    setSavingFlags(true);
    try {
      const result = await commitSimilarShotFlags(
        { id: projectId, createdAt: projectCreatedAt },
        plan.decisions,
        { explicitKeepId: keepId, replaceablePickIds: replaceable },
      );
      if (!turn.current()) return;
      if (result.status === 'changed' && result.change) {
        for (const entry of result.change.changes) {
          if (entry.after === 'pick') sessionKeptIdsRef.current.add(entry.id);
          else sessionKeptIdsRef.current.delete(entry.id);
        }
        setLastChange(result.change);
        setReviewUndoDepth(d => d + 1);
        setReviewRedoDepth(0);
        setStatusNotice({
          error: false,
          message: COPY.keepOneDone(keeper.title, result.rejected, plan.sparedManualCount),
        });
      } else if (result.status !== 'unchanged') {
        setStatusNotice({ error: true, message: COPY.flagWriteFailed });
      }
    } catch {
      if (turn.current()) setStatusNotice({ error: true, message: COPY.flagWriteFailed });
    } finally {
      setSavingFlags(false);
      turn.finish();
    }
  }, [documentsById, projectCreatedAt, projectId, reserveTurn, savingFlags, working]);

  const handleUndo = useCallback(async (target?: ProjectChange) => {
    if (savingFlags) return;
    setSavingFlags(true);
    try {
      const undone = await onUndo(target);
      if (undone !== false) {
        sessionKeptIdsRef.current.clear();
        setStatusNotice(null);
        if (target === undefined) {
          setReviewUndoDepth(d => Math.max(0, d - 1));
          setReviewRedoDepth(d => d + 1);
        }
      }
    } finally {
      setSavingFlags(false);
    }
  }, [onUndo, savingFlags]);

  const handleRedo = useCallback(async () => {
    if (savingFlags) return;
    setSavingFlags(true);
    try {
      const redone = await onRedo();
      if (redone !== false) {
        setStatusNotice(null);
        setReviewUndoDepth(d => d + 1);
        setReviewRedoDepth(d => Math.max(0, d - 1));
      }
    } finally {
      setSavingFlags(false);
    }
  }, [onRedo, savingFlags]);

  const handleSingleFlagInReview = useCallback(async (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => {
    if (flag === 'pick') sessionKeptIdsRef.current.delete(photo.id);
    if (documentFlag(photo) !== flag) {
      setReviewUndoDepth(d => d + 1);
      setReviewRedoDepth(0);
    }
    onSingleFlagPhoto(photo, flag);
  }, [onSingleFlagPhoto]);

  const handleChangeStackIndex = useCallback((nextIndex: number) => {
    setStatusNotice(null);
    setOpenStackIndex(nextIndex);
  }, []);

  const handleCancelScan = useCallback(() => {
    cancel();
    onLoadClose();
  }, [cancel, onLoadClose]);

  const closeReview = useCallback(() => {
    setOpenStackIndex(null);
    setReviewUndoDepth(0);
    setReviewRedoDepth(0);
    window.requestAnimationFrame(() => {
      openerRef.current?.focus();
    });
  }, []);

  const busy = working || savingFlags;
  const keepBestDisabled = busy || phase !== 'ready' || grouping.stacks.length === 0 || keepBestPlan.decisions.length === 0;

  return (
    <section
      aria-label={COPY.regionLabel}
      className="mt-2 space-y-3 pb-14"
      data-project-similar-shots-grid="true"
    >
      {/* Calm inline summary and bulk decision strip (sister to By Product's summary row) */}
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          {phase === 'loading' ? (
            <div className="flex min-w-0 flex-1 items-center gap-3" data-similar-shots-progress="true">
              <ProgressStatus
                className="numeric text-[12px] text-secondary"
                done={done}
                phase="scanning"
                text={COPY.scanning(done, total)}
                total={total}
              />
              <div className="h-1.5 w-32 overflow-hidden rounded-full bg-control-track">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-150 ease-pro"
                  style={{ width: `${total > 0 ? Math.round((done / total) * 100) : 0}%` }}
                />
              </div>
              <button
                className="btn focus-ring rounded bg-button-fill px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-button-fill-hover"
                data-similar-shots-cancel="true"
                onClick={handleCancelScan}
                type="button"
              >
                {COPY.cancelScan}
              </button>
            </div>
          ) : phase === 'cancelled' || phase === 'error' ? (
            <div className="flex items-center gap-3 text-[12px] text-secondary">
              <span>{phase === 'cancelled' ? COPY.scanCancelled : COPY.scanFailed}</span>
              <button
                className="btn focus-ring rounded bg-button-fill px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-button-fill-hover"
                onClick={retry}
                type="button"
              >
                {COPY.retryScan}
              </button>
            </div>
          ) : (
            <p className="numeric text-[12px] text-secondary" data-similar-shots-summary="true">
              {grouping.stacks.length > 0
                ? COPY.summary(grouping.stacks.length, stackedPhotoCount, grouping.singles.length)
                : COPY.noneFound(photos.length)}
            </p>
          )}
          {statusNotice ? (
            <span
              className={`text-[12px] ${statusNotice.error ? 'text-danger' : 'text-primary'}`}
              data-similar-shots-notice="true"
              role={statusNotice.error ? 'alert' : 'status'}
            >
              {statusNotice.message}
            </span>
          ) : null}
        </div>

        {grouping.stacks.length > 0 ? (
          <div className="flex shrink-0 items-center gap-2">
            {undoable && (!statusNotice || !statusNotice.error) ? (
              <ProjectUndoButton
                busy={busy}
                className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                data-similar-shots-undo="true"
                onFocusLost={onUndoFocusLost}
                onUndo={() => { void handleUndo(undoable); }}
              >
                {COPY.undo}
              </ProjectUndoButton>
            ) : null}
            <Tooltip content={keepBestPlan.decisions.length === 0 ? COPY.keepBestNothingToChange : COPY.keepBestOfEachTooltip} side="bottom">
              <button
                aria-disabled={keepBestDisabled || undefined}
                className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover aria-disabled:cursor-default aria-disabled:opacity-dim"
                data-similar-keep-best-all="true"
                onClick={() => { if (!keepBestDisabled) void handleKeepBestOfEach(); }}
                type="button"
              >
                <Check aria-hidden="true" className="h-3.5 w-3.5" />
                {COPY.keepBestOfEach}
              </button>
            </Tooltip>
          </div>
        ) : null}
      </div>

      {/* Stacks grid */}
      {grouping.stacks.length > 0 ? (
        <WindowedTileGrid
          ariaLabel={COPY.stacksSectionLabel}
          dataAttr={{ 'data-similar-stacks-list': 'true' }}
          footerHeight={64}
          gap={8}
          items={grouping.stacks}
          revealIndex={revealTargets.stackIdx}
          square={square}
          tileSize={tileSize}
          renderItem={(stack, index) => {
            const stackRefs = stack.shots
              .map(s => documentsById.get(s.id))
              .filter((r): r is LibraryDocumentRef => r !== undefined);
            if (stackRefs.length === 0) return null;

            const fullStack = fullStacksById.get(stack.id) ?? stack;
            const fullStackRefs = fullStack.shots
              .map(s => documentsById.get(s.id))
              .filter((r): r is LibraryDocumentRef => r !== undefined);
            const visiblePicked = stackRefs.find(r => documentFlag(r) === 'pick');
            const visibleRated = stackRefs.find(isHandChosenOrRated);
            const cover = visiblePicked ?? visibleRated ?? stackRefs[0]!;
            const settled = fullStackRefs.some(r => documentFlag(r) === 'pick');
            const manualRatedCover = !settled && fullStackRefs.some(isHandChosenOrRated);
            const reasonText = bestShotReasonLabel(stack.bestReason);
            const rating = documentRating(cover);
            const flag = documentFlag(cover);
            const flagLabel = flagBadge(cover);
            const selectedCount = stackRefs.filter(r => selectedIds.has(r.id)).length;
            const allSelected = selectedCount === stackRefs.length && stackRefs.length > 0;
            const someSelected = selectedCount > 0 && selectedCount < stackRefs.length;

            return (
              <div
                className="group relative flex min-w-0 flex-col pt-2"
                data-similar-stack-card={stack.id}
                data-similar-stack-count={String(stack.shots.length)}
                key={stack.id}
              >
                {/* Crisp layered stack edges behind the top photo */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none mx-3 h-1 rounded-t-md border-x border-t border-hairline bg-panel-raised opacity-65 transition-transform duration-150 ease-pro group-hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none mx-1.5 h-1 rounded-t-md border-x border-t border-hairline bg-panel-raised transition-transform duration-150 ease-pro group-hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0"
                />

                <div
                  className={`relative flex min-w-0 flex-col rounded-lg border bg-panel transition-[background-color,border-color,box-shadow] duration-150 ease-pro hover:border-control hover:bg-panel-raised ${
                    allSelected ? 'border-accent ring-2 ring-accent' : 'border-hairline'
                  }`}
                >
                  {selectionMode ? (
                    <Checkbox
                      aria-label={COPY.selectStackLabel(cover.title, stack.shots.length)}
                      checked={allSelected}
                      className="on-photo-check absolute left-1.5 top-1.5 z-10"
                      disabled={working}
                      indeterminate={someSelected}
                      label=""
                      onChange={() => onSelectGroup(stackRefs, !allSelected)}
                      rowClassName="min-h-4"
                    />
                  ) : null}

                  <button
                    aria-label={COPY.stackCardLabel(cover.title, stack.shots.length, reasonText, settled)}
                    className="focus-ring flex min-w-0 flex-col rounded-lg text-left"
                    data-similar-stack-open={stack.id}
                    onClick={event => {
                      openerRef.current = event.currentTarget;
                      setStatusNotice(null);
                      setReviewUndoDepth(0);
                      setReviewRedoDepth(0);
                      setOpenStackIndex(index);
                    }}
                    type="button"
                  >
                    <div
                      className={`relative w-full overflow-hidden rounded-t-lg bg-inset ${square ? '' : 'p-1'}`}
                      style={{
                        height: square ? undefined : tileSize.height,
                        aspectRatio: square ? '1 / 1' : undefined,
                      }}
                    >
                      <ProjectGridThumbnail
                        photo={cover}
                        projectId={projectId}
                        square={square}
                      />
                      {/* Stack count pill sits beside the selection checkbox when Select Photos is on */}
                      <span
                        className={`numeric pointer-events-none absolute top-1.5 inline-flex items-center gap-1 rounded-full border border-hairline bg-elevated px-2 py-0.5 text-[11px] font-semibold text-primary shadow-sm ${
                          selectionMode ? 'left-7' : 'left-1.5'
                        }`}
                        data-similar-stack-badge={String(stack.shots.length)}
                      >
                        <Layers aria-hidden="true" className="h-3 w-3 text-secondary" />
                        {stack.shots.length}
                      </span>
                      {flagLabel ? <ProjectFlagBadge flag={flag} label={flagLabel} /> : null}
                      {rating !== null ? (
                        <span className="numeric pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-secondary shadow-sm">
                          <span aria-hidden="true">{rating}★</span>
                          <span className="sr-only">{ratingLabel(cover)}</span>
                        </span>
                      ) : null}
                    </div>

                    <div className="flex min-w-0 flex-col gap-0.5 px-2 py-2">
                      <span className="truncate text-[12px] font-medium leading-[15px] text-primary">
                        {cover.title}
                      </span>
                      <div className="flex items-center gap-1.5 text-[11px] leading-4 text-secondary">
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: settled || manualRatedCover ? 'var(--text-secondary)' : 'var(--door)' }}
                        />
                        <span className="truncate" data-similar-stack-reason={stack.bestReason}>
                          {settled ? COPY.settledBadge : manualRatedCover ? COPY.ratedBadge : reasonText}
                        </span>
                      </div>
                    </div>
                  </button>
                </div>
              </div>
            );
          }}
        />
      ) : null}

      {/* Single shots (windowed when large so 400+ singles never mount all thumbnails at once) */}
      {grouping.singles.length > 0 ? (
        <div className="space-y-2 pt-1" data-similar-singles-section="true">
          {grouping.stacks.length > 0 ? (
            <div className="flex items-baseline gap-2">
              <h3 className="text-[13px] font-semibold text-primary">{COPY.singlesTitle}</h3>
              <span className="numeric text-[11px] text-secondary">{COPY.singlesCount(grouping.singles.length)}</span>
            </div>
          ) : null}
          <WindowedTileGrid
            ariaLabel={COPY.singlesSectionLabel}
            footerHeight={30}
            gap={8}
            items={grouping.singles}
            revealIndex={revealTargets.singleIdx}
            square={square}
            tileSize={tileSize}
            renderItem={id => {
              const photo = documentsById.get(id);
              if (!photo) return null;
              const selected = selectedIds.has(photo.id);
              const flag = documentFlag(photo);
              const flagLabel = flagBadge(photo);
              const rating = documentRating(photo);

              return (
                <div
                  className={`group relative flex min-w-0 flex-col rounded-lg border border-transparent transition-[background-color,box-shadow] duration-150 ease-pro hover:bg-panel-raised ${
                    selected ? 'bg-accent-surface ring-2 ring-accent' : ''
                  }`}
                  data-project-doc-tile={photo.id}
                  data-similar-single-tile={photo.id}
                  key={photo.id}
                >
                  <div
                    className={`relative w-full overflow-hidden rounded-lg bg-panel ${square ? '' : 'p-1'}`}
                    style={{
                      height: square ? undefined : tileSize.height,
                      aspectRatio: square ? '1 / 1' : undefined,
                    }}
                  >
                    <button
                      aria-label={photo.title}
                      aria-pressed={selected}
                      className={`focus-ring focus-ring-overlay absolute inset-0 h-full w-full ${square ? '' : 'p-1'}`}
                      data-project-photo-target={photo.id}
                      onClick={event => onActivatePhoto(photo, event, orderedPhotos)}
                      onDoubleClick={event => {
                        if (!working && photo.source.kind !== 'placeholder') {
                          onOpenPhoto(photo, event.currentTarget);
                        }
                      }}
                      onKeyDown={event => {
                        if (working || event.metaKey || event.ctrlKey || event.altKey) return;
                        const lower = event.key.toLowerCase();
                        if (event.key === ' ') {
                          event.preventDefault();
                          onQuickLookPhoto(photo);
                        } else if (event.key === 'Enter' && photo.source.kind !== 'placeholder') {
                          event.preventDefault();
                          onOpenPhoto(photo, event.currentTarget);
                        } else if (lower === 'p' || lower === 'x' || lower === 'u') {
                          event.preventDefault();
                          onFlagPhoto(photo, lower === 'p' ? 'pick' : lower === 'x' ? 'reject' : null);
                        }
                      }}
                      type="button"
                    >
                      <div className={rejectDimClass(flag, selected)}>
                        <ProjectGridThumbnail photo={photo} projectId={projectId} square={square} />
                      </div>
                    </button>
                    {selectionMode ? (
                      <Checkbox
                        aria-label={PROJECT_DOCUMENT_SELECTION_COPY.checkbox(photo.title)}
                        checked={selected}
                        className="on-photo-check absolute left-1.5 top-1.5 z-10"
                        disabled={working}
                        label=""
                        onChange={event => onToggleCheckPhoto(photo, (event.nativeEvent as globalThis.MouseEvent).shiftKey, orderedPhotos)}
                        rowClassName="min-h-4"
                      />
                    ) : null}
                    {flagLabel ? <ProjectFlagBadge flag={flag} label={flagLabel} /> : null}
                    {rating !== null ? (
                      <span className="numeric pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-secondary shadow-sm">
                        {rating}★
                      </span>
                    ) : null}
                  </div>
                  <div className="mb-1 mt-1.5 px-1.5">
                    <span className="block truncate text-[12px] font-medium leading-[15px] text-primary">
                      {photo.title}
                    </span>
                  </div>
                </div>
              );
            }}
          />
        </div>
      ) : null}

      {/* Side-by-side synced stack review modal */}
      {openStackIndex !== null && grouping.stacks[openStackIndex] ? (
        <SimilarStackReview
          busy={busy}
          canRedo={canRedoInReview}
          canUndo={canUndoInReview}
          documentsById={documentsById}
          onChangeStackIndex={handleChangeStackIndex}
          onClose={closeReview}
          onKeepOne={handleKeepOneInStack}
          onRedo={handleRedo}
          onSingleFlag={handleSingleFlagInReview}
          onUndo={() => handleUndo()}
          stackIndex={openStackIndex}
          stacks={grouping.stacks}
          statusMessage={statusNotice?.message ?? null}
        />
      ) : null}
    </section>
  );
}
