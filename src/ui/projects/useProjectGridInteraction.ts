import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type RefObject } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { loadLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import { useEditorStore } from '@/state/editorStore';
import { rememberLeftForPhoto } from './projectGridScrollState';
import {
  PROJECT_GRID_FIRST_TILES, PROJECT_GRID_OVERSCAN_ROWS, PROJECT_GRID_REASON_HEIGHT, PROJECT_GRID_SIZES, PROJECT_GRID_UNMEASURED_TILES, estimatedProjectGridTileHeight, gridArrowIndex,
  isMostlySquareProject, projectGridColumns, projectGridIndexesInBox, projectGridLayout, projectGridRange, projectGridVisibleRange, readProjectGridView, writeProjectGridView,
  type ProjectGridLayout, type ProjectGridRange,
} from './projectGridViewState';
import type { MarqueeBox } from './useProjectGridMarquee';
import { lastProjectTileSpot, projectSpotLanding, projectSpotNeighbour, projectTileSpotInFlatGrid, projectTileTarget, type ProjectTileSpot } from './projectTileSpot';

interface GridPorts {
  projectId: string;
  documents?: readonly LibraryDocumentRef[];
  shown: readonly LibraryDocumentRef[];
  /** Full ordered photo list including any pinned/first-row tiles above the windowed grid; defaults to `shown`. */
  allShown?: readonly LibraryDocumentRef[];
  /** False while async Look states or Look-scope filters are still loading and could change heights or visibility. */
  contentReady?: boolean;
  /** True when the grouped By Product view replaces the flat grid. */
  grouped?: boolean;
  /** Focuses a photo in its product group, mounting its row first; false when no group holds it. */
  focusGrouped?: (id: string, block: ScrollLogicalPosition) => boolean;
  reset?: number;
  renameOpen: boolean;
  /** Triage reasons by photo id; a row holding one is taller by the reason box. */
  reasons: ReadonlyMap<string, string>;
  selected: ReadonlySet<string>;
  selectedPhotos: () => readonly LibraryDocumentRef[];
  pane: RefObject<HTMLDivElement>;
  floatingBarVisible: boolean;
  busy: boolean;
  /** True while the page is busy only with ratings, flags or an Undo being saved: arrows and marks then go on, so a fast run loses none. */
  savingMarks: () => boolean;
  select: (id: string) => void;
  /** True while Select is on: bare Arrow/Home/End then move focus only and Space ticks the focused photo. */
  selecting: boolean;
  toggle: (id: string) => void;
  selectRange: (id: string, shown: readonly LibraryDocumentRef[], origin?: string) => void;
  open: (photo: LibraryDocumentRef, opener: HTMLButtonElement) => void;
  rename: (photos: readonly LibraryDocumentRef[]) => void;
  rate: (photo: LibraryDocumentRef, value: number | null) => void;
  flag: (photo: LibraryDocumentRef, value: 'pick' | 'reject' | null) => void;
  /** Delete and Backspace: opens the question Remove from Project asks. */
  remove: (photos: readonly LibraryDocumentRef[]) => void;
}

/** The grid's content width and the pane's viewport in the grid's own coordinates. */
interface GridViewport { width: number; top: number; height: number }
interface Reveal { id: string; focus: boolean; block: ScrollLogicalPosition; attempts: number; minReset?: number; keepPlace?: boolean }

const EMPTY_RANGE: ProjectGridRange = { startRow: 0, endRow: 0 };
const STICKY_HEADER = '[data-project-sticky-top]';
const FLOATING_SELECTION = '[data-project-selection-floating]';

/** The keys a person alternates quickly while reviewing: move, rate, flag. */
export const isGridReviewKey = (key: string): boolean => /^(?:Arrow(?:Left|Right|Up|Down)|Home|End|[0-5pPxXuU])$/u.test(key);

function readPaneViewport(pane: HTMLElement) {
  const paneTop = pane.getBoundingClientRect().top + pane.clientTop;
  const paneBottom = paneTop + pane.clientHeight;
  const sticky = pane.querySelector(STICKY_HEADER)?.getBoundingClientRect();
  const floating = pane.querySelector(FLOATING_SELECTION)?.getBoundingClientRect();
  return {
    paneTop,
    insetTop: sticky ? Math.max(0, Math.round(sticky.bottom - paneTop)) : 0,
    insetBottom: floating?.height && floating.bottom > paneTop ? Math.max(0, Math.round(paneBottom - floating.top)) : 0,
  };
}

function photoTarget(grid: HTMLElement | null, id: string): HTMLButtonElement | null {
  if (!grid) return null;
  for (const button of grid.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]')) {
    if (button.dataset.projectPhotoTarget === id) return button;
  }
  return null;
}

/** Scrolls by the whole tile, so the name under the photo comes into view with it. */
function showTile(target: HTMLElement, block: ScrollLogicalPosition): void {
  (target.closest<HTMLElement>('[data-project-doc-tile]') ?? target).scrollIntoView?.({ block });
}

export function useProjectGridInteraction(ports: GridPorts) {
  const [scope, setScope] = useState(() => ({ projectId: ports.projectId, ...readProjectGridView(ports.projectId) }));
  const [quickLookId, setQuickLookId] = useState<string | null>(null);
  // Back from the editor, Tab and the first arrow key start on the photo that was open, if it is in view.
  const [activeId, setActiveId] = useState<string | null>(() => readProjectGridView(ports.projectId).selected.at(-1) ?? null);
  const [infoId, setInfoId] = useState<string | null>(null);
  const [gridFocused, setGridFocused] = useState(false);
  const [scrollPending, setScrollPending] = useState(() => readProjectGridView(ports.projectId).scrollTop > 0);
  const [viewport, setViewport] = useState<GridViewport | null>(null);
  const [noLayout, setNoLayout] = useState(false);
  const [measured, setMeasured] = useState<{ key: string; tile: number; reason: number } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const groupedLayoutReady = useRef(false);
  const focusedId = useRef<string | null>(null);
  const focusedIndex = useRef(0);
  const focusedTargetRef = useRef<HTMLButtonElement | null>(null);
  const prevShownRef = useRef(ports.shown);
  const scrolledRef = useRef(false);
  const wasQuickLookId = useRef<string | null>(null);
  const wasInfoId = useRef<string | null>(null);
  const wasRenameOpen = useRef(ports.renameOpen);
  const renameOrigin = useRef<{ id: string; index: number; opener: HTMLElement | null; spot: ProjectTileSpot | null } | null>(null);
  const quickLookSpot = useRef<ProjectTileSpot | null>(null);
  if (scope.projectId !== ports.projectId) {
    const nextView = readProjectGridView(ports.projectId);
    setScope({ projectId: ports.projectId, ...nextView });
    setQuickLookId(null);
    setInfoId(null);
    setActiveId(nextView.selected.at(-1) ?? null);
    setGridFocused(false);
    setScrollPending(nextView.scrollTop > 0);
    groupedLayoutReady.current = false;
    focusedId.current = null;
    focusedIndex.current = 0;
    focusedTargetRef.current = null;
    prevShownRef.current = ports.shown;
    scrolledRef.current = false;
    wasRenameOpen.current = ports.renameOpen;
    renameOrigin.current = null;
  }
  const size = PROJECT_GRID_SIZES[scope.size];
  const squareSource = ports.documents ?? ports.shown;
  const autoSquare = useMemo(() => isMostlySquareProject(squareSource), [squareSource]);
  const effectiveSquare = scope.squareExplicit ? scope.square : autoSquare;

  // ── Window over the shown photos ──
  const hasProducts = useMemo(() => ports.shown.some(photo => Boolean(photo.product?.sku || photo.product?.handle)), [ports.shown]);
  const columns = viewport ? projectGridColumns(viewport.width, size.width) : 1;
  const metricsKey = `${scope.size}:${effectiveSquare ? Math.round(viewport?.width ?? 0) : 'fixed'}:${columns}:${hasProducts ? 'sku' : 'plain'}`;
  const tileHeight = measured?.key === metricsKey && measured.tile > 0
    ? measured.tile
    : estimatedProjectGridTileHeight(size.height, effectiveSquare, viewport?.width ?? 0, columns);
  const reasonHeight = measured?.key === metricsKey && measured.reason > 0 ? measured.reason : PROJECT_GRID_REASON_HEIGHT;
  const windowed = viewport !== null;
  const layout = useMemo<ProjectGridLayout | null>(
    () => (windowed ? projectGridLayout(ports.shown, ports.reasons, columns, tileHeight, reasonHeight) : null),
    [windowed, ports.shown, ports.reasons, columns, tileHeight, reasonHeight],
  );
  const range = layout && viewport ? projectGridRange(layout, viewport.top, viewport.height) : EMPTY_RANGE;
  const visibleRange = layout && viewport ? projectGridVisibleRange(layout, viewport.top, viewport.height) : EMPTY_RANGE;
  const start = layout ? range.startRow * layout.columns : 0;
  const end = layout ? Math.min(ports.shown.length, range.endRow * layout.columns) : Math.min(ports.shown.length, noLayout ? PROJECT_GRID_UNMEASURED_TILES : PROJECT_GRID_FIRST_TILES);
  const visibleStart = layout ? visibleRange.startRow * layout.columns : 0;
  const visibleEnd = layout ? Math.min(ports.shown.length, visibleRange.endRow * layout.columns) : end;
  const items = useMemo(() => ports.shown.slice(start, end), [ports.shown, start, end]);
  const indexById = useMemo(() => new Map(ports.shown.map((photo, index) => [photo.id, index])), [ports.shown]);
  const allShown = ports.allShown ?? ports.shown;
  const allIndexById = useMemo(() => new Map(allShown.map((photo, index) => [photo.id, index])), [allShown]);
  const paddingTop = layout ? layout.offsets[range.startRow] : 0;
  const paddingBottom = layout ? layout.offsets[layout.rows] - layout.offsets[range.endRow] : 0;
  let visibleSelectedId: string | null = null;
  for (let index = visibleStart; index < visibleEnd; index += 1) {
    const candidate = ports.shown[index];
    if (candidate && ports.selected.has(candidate.id)) {
      visibleSelectedId = candidate.id;
      break;
    }
  }
  const visibleFallbackId = visibleSelectedId ?? ports.shown[visibleStart]?.id ?? items[0]?.id ?? null;

  // The rows a scroll reaches next: their pictures are read now, so a tile mounts with its photo and not with a grey
  // block that a second render replaces. Off-screen URLs stay within `MAX_LIBRARY_THUMBNAIL_URLS`.
  const rowsAhead = layout ? PROJECT_GRID_OVERSCAN_ROWS * layout.columns : 0;
  useEffect(() => {
    if (!rowsAhead) return;
    for (const photo of [...ports.shown.slice(end, end + rowsAhead), ...ports.shown.slice(Math.max(0, start - rowsAhead), start)]) {
      if (photo.thumbnail) void loadLibraryThumbnailUrl(photo.thumbnail);
    }
  }, [ports.shown, start, end, rowsAhead]);

  const contentReady = ports.contentReady ?? true;
  const grouped = ports.grouped ?? scope.groupByProduct;

  // Event handlers and deferred reveals read the latest window through refs, never a stale render's closure.
  const latest = useRef({ shown: ports.shown, allShown, indexById, layout, range, start, end, viewport, contentReady, grouped });
  const pendingReveal = useRef<Reveal | null>(null);
  const pendingRestore = useRef<number | null>(null);
  const persistTimer = useRef<number | null>(null);
  const revealer = useRef<(index: number, focus: boolean, block: ScrollLogicalPosition) => void>(() => undefined);
  /**
   * Stable across renders so effects can depend on it; a photo that is not shown yet, or whose projection is
   * resetting in the same turn (`afterCommit`), is revealed once the new projection commits.
   */
  const revealPhoto = useCallback((id: string, block: ScrollLogicalPosition, options?: { afterCommit?: boolean; minReset?: number }) => {
    if (options?.afterCommit || options?.minReset !== undefined) {
      pendingReveal.current = { id, focus: false, block, attempts: 0, minReset: options.minReset };
      return;
    }
    const index = latest.current.indexById.get(id);
    if (index !== undefined) revealer.current(index, false, block);
    else pendingReveal.current = { id, focus: false, block, attempts: 0 };
  }, []);

  const readViewport = (): GridViewport | null => {
    const pane = ports.pane.current;
    const grid = gridRef.current;
    if (!pane || !grid || grid.clientWidth <= 0 || pane.clientHeight <= 0) return null;
    const { paneTop, insetTop, insetBottom } = readPaneViewport(pane);
    return {
      width: grid.clientWidth,
      top: Math.round(paneTop + insetTop - grid.getBoundingClientRect().top),
      height: Math.max(1, pane.clientHeight - insetTop - insetBottom),
    };
  };
  /**
   * Re-renders only when the measured size or the rows that should be mounted change, not on every scroll event.
   * The decision is taken here rather than in a state updater, so an unchanged window never calls the detail view.
   */
  const syncViewport = (): boolean => {
    const next = readViewport();
    if (!next) return false;
    const { viewport: current, layout: currentLayout, range: currentRange } = latest.current;
    if (current && currentLayout && current.width === next.width && current.height === next.height) {
      const nextRange = projectGridRange(currentLayout, next.top, next.height);
      if (nextRange.startRow === currentRange.startRow && nextRange.endRow === currentRange.endRow) return false;
    }
    latest.current = { ...latest.current, viewport: next };
    setViewport(next);
    return true;
  };

  const setFocusedPhoto = (id: string | null, index: number) => {
    focusedId.current = id;
    focusedIndex.current = index;
    setActiveId(current => (current === id ? current : id));
  };
  const scrollTop = useRef(readProjectGridView(ports.projectId).scrollTop);
  const gridColumns = () => {
    if (latest.current.layout) return latest.current.layout.columns;
    const grid = gridRef.current;
    const first = grid?.querySelector<HTMLElement>('[data-project-doc-tile]');
    const gap = grid ? parseFloat(getComputedStyle(grid).columnGap) || 0 : 0;
    return grid && first ? Math.max(1, Math.floor((grid.clientWidth + gap) / (first.getBoundingClientRect().width + gap))) : 1;
  };
  /**
   * Brings a shown photo into view, then optionally focuses it. An unmounted photo is reached by scrolling the pane
   * to its row first; the focus waits for the commit that mounts it.
   */
  const reveal = (index: number, focus: boolean, block: ScrollLogicalPosition) => {
    const photo = latest.current.shown[index];
    if (!photo) return;
    const target = photoTarget(gridRef.current, photo.id);
    if (target) {
      pendingReveal.current = null;
      showTile(target, block);
      if (focus) target.focus({ preventScroll: true });
      return;
    }
    pendingReveal.current = { id: photo.id, focus, block, attempts: 0 };
    scrollToRow(index, block);
  };
  /** Scrolls the pane to a row from the estimated layout; the photo's own scrollIntoView corrects it once mounted. */
  const scrollToRow = (index: number, block: ScrollLogicalPosition): boolean => {
    const pane = ports.pane.current;
    const grid = gridRef.current;
    const currentLayout = latest.current.layout;
    if (!pane || !grid || !currentLayout) return false;
    const row = Math.floor(index / currentLayout.columns);
    const { paneTop, insetTop, insetBottom } = readPaneViewport(pane);
    const gridTop = grid.getBoundingClientRect().top - paneTop + pane.scrollTop;
    const rowTop = gridTop + currentLayout.offsets[row];
    const rowBottom = gridTop + currentLayout.offsets[row + 1];
    const visibleBottom = pane.clientHeight - insetBottom;
    if (block === 'center') pane.scrollTop = (rowTop + rowBottom - insetTop - visibleBottom) / 2;
    else if (rowTop < pane.scrollTop + insetTop || block === 'start') pane.scrollTop = rowTop - insetTop;
    else pane.scrollTop = rowBottom - visibleBottom;
    return syncViewport();
  };

  const applyPendingRestore = useCallback(() => {
    const wanted = pendingRestore.current;
    if (wanted === null || !latest.current.contentReady) return;
    const pane = ports.pane.current;
    if (!pane) return;
    if (latest.current.allShown.length === 0) {
      pendingRestore.current = null;
      setScrollPending(false);
      if (Number.isFinite(pane.scrollTop)) scrollTop.current = pane.scrollTop;
      return;
    }
    if (latest.current.grouped) {
      if (!groupedLayoutReady.current) return;
    } else if (!gridRef.current || !latest.current.layout) {
      return;
    }
    if (Math.abs(pane.scrollTop - wanted) > 1) pane.scrollTop = wanted;
    scrollTop.current = pane.scrollTop;
    pendingRestore.current = null;
    setScrollPending(false);
  }, [ports.pane]);

  const notifyGroupedReady = useCallback(() => {
    groupedLayoutReady.current = true;
    applyPendingRestore();
  }, [applyPendingRestore]);

  useLayoutEffect(() => {
    scrollTop.current = readProjectGridView(ports.projectId).scrollTop;
    pendingRestore.current = scrollTop.current > 0 ? scrollTop.current : null;
    setScrollPending(pendingRestore.current !== null);
    groupedLayoutReady.current = false;
    pendingReveal.current = null;
    const pane = ports.pane.current;
    if (pane) pane.scrollTop = scrollTop.current;
    return () => {
      if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
      persistTimer.current = null;
      rememberLeftForPhoto(useEditorStore.getState().hubOpen ? null : ports.projectId);
      if (pane) {
        writeProjectGridView(ports.projectId, {
          scrollTop: pendingRestore.current ?? (Number.isFinite(pane.scrollTop) ? pane.scrollTop : scrollTop.current),
        });
      }
    };
  }, [ports.projectId, ports.pane]);
  useEffect(() => {
    const pane = ports.pane.current;
    if (!pane) return undefined;
    const cancel = () => {
      if (pendingRestore.current === null) return;
      pendingRestore.current = null;
      setScrollPending(false);
      if (Number.isFinite(pane.scrollTop)) scrollTop.current = pane.scrollTop;
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (pendingRestore.current === null) return;
      if (/^(?:Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown| )$/u.test(event.key)) cancel();
    };
    pane.addEventListener('wheel', cancel, { passive: true });
    pane.addEventListener('pointerdown', cancel, { passive: true });
    pane.addEventListener('keydown', onKeyDown);
    return () => {
      pane.removeEventListener('wheel', cancel);
      pane.removeEventListener('pointerdown', cancel);
      pane.removeEventListener('keydown', onKeyDown);
    };
  }, [ports.pane, ports.projectId]);
  useLayoutEffect(() => {
    const pane = ports.pane.current;
    if (!pane) return undefined;
    const sticky = pane.querySelector(STICKY_HEADER);
    const floating = pane.querySelector(FLOATING_SELECTION);
    // The hub's notice seat stands over this page, outside it, so it is told where the page starts and what floats at its foot.
    const chrome = pane.closest<HTMLElement>('.app-chrome');
    let lastStickyH = '';
    let lastFloatingInset = '';
    let lastNoticeStart = '';
    let lastNoticeLift = '';
    const syncScrollPadding = () => {
      const paneRect = pane.getBoundingClientRect();
      const chromeRect = chrome?.getBoundingClientRect();
      const paneTop = paneRect.top + pane.clientTop;
      const headerInset = sticky ? Math.max(0, sticky.getBoundingClientRect().bottom - paneTop) : 0;
      const floatingRect = floating?.getBoundingClientRect();
      // The sticky bottom offset starts inside the pane's padding. Reserve both gaps for photo reveals.
      const floatingInset = floating && floatingRect ? floatingRect.height
        + (Number.parseFloat(getComputedStyle(floating).bottom) || 0)
        + (Number.parseFloat(getComputedStyle(pane).paddingBottom) || 0) : 0;
      // On a short page the sticky selection bar rests in flow above the pane's foot; keep the seat itself above its top so even 3+ stacked notices clear it.
      const noticeLift = floating && floatingRect && floatingRect.height > 0
        ? Math.max(floatingInset, Math.max(0, (chromeRect?.bottom ?? paneRect.bottom) - floatingRect.top) + 8)
        : 0;
      const nextStickyH = `${Math.ceil(headerInset)}px`;
      const nextFloatingInset = `${Math.ceil(floatingInset)}px`;
      const nextNoticeStart = `${Math.max(0, Math.round(paneRect.left - (chromeRect?.left ?? 0)))}px`;
      const nextNoticeLift = `${Math.ceil(noticeLift)}px`;
      if (nextStickyH !== lastStickyH) { pane.style.setProperty('--project-sticky-h', nextStickyH); lastStickyH = nextStickyH; }
      if (nextFloatingInset !== lastFloatingInset) { pane.style.setProperty('--project-floating-inset', nextFloatingInset); lastFloatingInset = nextFloatingInset; }
      if (chrome && nextNoticeStart !== lastNoticeStart) { chrome.style.setProperty('--hub-notice-start', nextNoticeStart); lastNoticeStart = nextNoticeStart; }
      if (chrome && nextNoticeLift !== lastNoticeLift) { chrome.style.setProperty('--hub-notice-lift', nextNoticeLift); lastNoticeLift = nextNoticeLift; }
    };
    const forgetNotices = () => { for (const name of ['--hub-notice-start', '--hub-notice-lift']) chrome?.style.removeProperty(name); };
    syncScrollPadding();
    if (typeof ResizeObserver === 'undefined') return forgetNotices;
    const observer = new ResizeObserver(() => {
      syncScrollPadding();
      syncViewport();
    });
    observer.observe(pane);
    if (sticky) observer.observe(sticky);
    if (floating) observer.observe(floating);
    if (gridRef.current) observer.observe(gridRef.current);
    let scrollFrame = 0;
    const onScroll = () => {
      if (scrollFrame !== 0) return;
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = 0;
        syncScrollPadding();
      });
    };
    if (floating) pane.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (floating) pane.removeEventListener('scroll', onScroll);
      if (scrollFrame !== 0) window.cancelAnimationFrame(scrollFrame);
      observer.disconnect();
      forgetNotices();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measurements read current elements and window state through refs.
  }, [ports.pane, ports.projectId, ports.floatingBarVisible]);
  // Every commit: refresh the refs, measure one tile, restore a saved scroll once the full height stands, follow
  // layout moves above the grid, and finish a reveal whose photo is now mounted. State is set only when a measured
  // value changes, so the every-commit run settles.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberate every-commit measurement; setters are change-guarded
  useLayoutEffect(() => {
    latest.current = { shown: ports.shown, allShown, indexById, layout, range, start, end, viewport, contentReady, grouped };
    revealer.current = reveal;
    if (!grouped) groupedLayoutReady.current = false;
    const grid = gridRef.current;
    let scheduled = false;
    if (grid && layout) {
      const tile = grid.querySelector<HTMLElement>('[data-project-doc-tile]');
      const reason = grid.querySelector<HTMLElement>('[data-project-triage-reason]');
      const reasonHeightNow = reason?.offsetHeight ?? 0;
      const tileHeightNow = tile ? tile.offsetHeight - (tile.contains(reason) ? reasonHeightNow : 0) : 0;
      if (tileHeightNow > 0 && (measured?.key !== metricsKey || Math.abs(measured.tile - tileHeightNow) > 0.5
        || (reasonHeightNow > 0 && Math.abs(measured.reason - reasonHeightNow) > 0.5))) {
        setMeasured({ key: metricsKey, tile: tileHeightNow, reason: reasonHeightNow || (measured?.key === metricsKey ? measured.reason : 0) });
        scheduled = true;
      }
    }
    applyPendingRestore();
    if (syncViewport()) scheduled = true;
    if (grid && !layout && !scheduled && !noLayout) { setNoLayout(true); scheduled = true; }
    const wanted = pendingReveal.current;
    if (wanted && (wanted.minReset === undefined || (ports.reset ?? 0) >= wanted.minReset)) {
      if (!indexById.has(wanted.id)) pendingReveal.current = null;
      else {
        const target = photoTarget(grid, wanted.id);
        if (target) {
          // Tiles of a new size are still being measured, which moves this photo again.
          if (wanted.keepPlace && scheduled && wanted.attempts < 3) wanted.attempts += 1;
          else pendingReveal.current = null;
          showTile(target, wanted.block);
          if (wanted.focus) target.focus({ preventScroll: true });
        } else if (layout && wanted.attempts < 3) {
          // The first measured commit, or a corrected row estimate, can leave the photo just outside the window.
          wanted.attempts += 1;
          if (scrollToRow(indexById.get(wanted.id) ?? 0, wanted.block)) scheduled = true;
          if (!scheduled) pendingReveal.current = null;
        } else if (!scheduled) {
          pendingReveal.current = null;
        }
      }
    }
  });
  useEffect(() => {
    if (scope.projectId !== ports.projectId) return;
    writeProjectGridView(ports.projectId, {
      size: scope.size,
      ...(scope.squareExplicit ? { square: scope.square, squareExplicit: true } : {}),
      groupByProduct: scope.groupByProduct,
      sort: scope.sort,
    });
  }, [ports.projectId, scope]);
  const revealPhotoInPane = (photoId: string, focus: boolean, block: ScrollLogicalPosition) => {
    const windowedIndex = latest.current.indexById.get(photoId);
    if (windowedIndex !== undefined) {
      reveal(windowedIndex, focus, block);
      return;
    }
    const target = photoTarget(ports.pane.current, photoId);
    if (!target) return;
    showTile(target, block);
    if (focus) target.focus({ preventScroll: true });
  };
  /**
   * Returns focus to a photo, in the copy the action started from: By Product draws a photo that needs the person twice,
   * and its product group's rows are windowed. A photo that is gone hands focus to the tile beside it. False when the
   * page has no tile to give.
   */
  const returnToPhoto = (id: string, spot: ProjectTileSpot | null, block: ScrollLogicalPosition): boolean => {
    const pane = ports.pane.current;
    if (!pane) return false;
    const windowedIndex = indexById.get(id);
    if (!grouped && windowedIndex !== undefined) {
      setFocusedPhoto(id, windowedIndex);
      reveal(windowedIndex, true, block);
      return true;
    }
    const shown = allIndexById.has(id);
    const copy = !spot ? null : shown ? projectTileTarget(pane, id, spot.region) : projectSpotNeighbour(pane, spot);
    if (!copy && shown && grouped && ports.focusGrouped?.(id, block)) return true;
    const target = copy ?? (shown ? projectTileTarget(pane, id) : null);
    if (!target) return false;
    showTile(target, block);
    target.focus({ preventScroll: true });
    return true;
  };
  const focusPhoto = (allIndex: number, extendRange: boolean, origin: string) => {
    const photo = allShown[allIndex];
    if (!photo) return;
    if (extendRange) ports.selectRange(photo.id, allShown, origin);
    else if (!ports.selecting) ports.select(photo.id);
    const windowedIndex = indexById.get(photo.id);
    setFocusedPhoto(photo.id, windowedIndex ?? allIndex);
    if (windowedIndex !== undefined) {
      // The first keyboard selection mounts the bar. Reveal once its scroll padding is in place.
      if (ports.floatingBarVisible) reveal(windowedIndex, true, 'nearest');
      else pendingReveal.current = { id: photo.id, focus: true, block: 'nearest', attempts: 0 };
    } else {
      revealPhotoInPane(photo.id, true, 'nearest');
    }
  };
  /** Before the tiles change size or shape: the selected photo in view, else the first photo in view, stays in view. */
  const keepPlace = () => {
    const now = readViewport();
    const { layout: current, shown } = latest.current;
    if (!now || !current || pendingRestore.current !== null) return;
    const rows = projectGridVisibleRange(current, now.top, now.height);
    const inView = shown.slice(rows.startRow * current.columns, rows.endRow * current.columns);
    const chosen = inView.find(photo => ports.selected.has(photo.id));
    const anchor = chosen ?? (now.top > 0 ? inView[0] : undefined);
    if (anchor) pendingReveal.current = { id: anchor.id, focus: false, block: chosen ? 'nearest' : 'start', attempts: 0, keepPlace: true };
  };
  const landRef = useRef<(id: string) => void>(() => undefined);
  landRef.current = id => {
    pendingRestore.current = null;
    setScrollPending(false);
    const index = indexById.get(id) ?? allIndexById.get(id) ?? 0;
    setFocusedPhoto(id, index);
    // 'start' shows as many of the new photos as fit. The grid's first photo keeps what stands above it (the suggested
    // look, the import's summary) on screen instead of scrolling it away under the header.
    revealPhotoInPane(id, true, index === 0 ? 'nearest' : 'start');
  };
  const landOnPhoto = useCallback((id: string) => landRef.current(id), []);
  const closeInfo = useCallback(() => setInfoId(null), []);
  // Opened on one of several selected photos, Quick Look walks those; otherwise every shown photo.
  const quickLookPhotos = useMemo(() => {
    if (quickLookId === null || ports.selected.size < 2 || !ports.selected.has(quickLookId)) return allShown;
    const chosen = allShown.filter(photo => ports.selected.has(photo.id));
    return chosen.length > 1 ? chosen : allShown;
  }, [quickLookId, ports.selected, allShown]);
  const quickLookSelection = quickLookPhotos !== allShown;
  const quickLookIndex = quickLookId === null ? -1
    : quickLookSelection ? quickLookPhotos.findIndex(photo => photo.id === quickLookId) : allIndexById.get(quickLookId) ?? -1;
  const quickLook = quickLookIndex >= 0 ? quickLookPhotos[quickLookIndex] ?? null : null;
  const lastQuickLookIndex = useRef(0);
  const quickLookLeft = useRef<string | null>(null);
  if (quickLook) lastQuickLookIndex.current = allIndexById.get(quickLook.id) ?? 0;
  // A mark can take the photo out of a filtered grid; Quick Look goes on to the photo that took its place.
  else if (quickLookId !== null && allShown.length > 0) {
    const next = allShown[Math.min(lastQuickLookIndex.current, allShown.length - 1)]!;
    if (next.id !== quickLookId) {
      quickLookLeft.current = quickLookId;
      setQuickLookId(next.id);
    }
  }
  const followQuickLook = (from: string, to: string) => {
    if (!ports.selecting && ports.selected.size === 1 && ports.selected.has(from)) ports.select(to);
  };
  useEffect(() => {
    const from = quickLookLeft.current;
    quickLookLeft.current = null;
    if (from !== null && quickLookId !== null) followQuickLook(from, quickLookId);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only as Quick Look moves; the ports are this commit's
  }, [quickLookId]);
  const info = infoId ? allShown[allIndexById.get(infoId) ?? -1] ?? null : null;
  const beginRename = (photo: LibraryDocumentRef, targets: readonly LibraryDocumentRef[]) => {
    const active = document.activeElement instanceof HTMLElement && !document.activeElement.closest('[role="menu"], [data-radix-menu-content]')
      ? document.activeElement
      : null;
    renameOrigin.current = { id: photo.id, index: indexById.get(photo.id) ?? -1, opener: active, spot: lastProjectTileSpot(ports.pane.current, photo.id) };
    ports.rename(targets);
  };
  // Runs after every commit to keep focus on the photo it belongs to as rows mount and unmount; focus state is set
  // only when it changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberate every-commit focus repair; setter is change-guarded
  useLayoutEffect(() => {
    const shownChanged = prevShownRef.current !== ports.shown;
    prevShownRef.current = ports.shown;
    const didScroll = scrolledRef.current;
    scrolledRef.current = false;

    // Quick Look and Photo Info hand focus back to their photo the same way.
    const previousId = wasQuickLookId.current ?? wasInfoId.current;
    wasQuickLookId.current = quickLook ? quickLook.id : null;
    wasInfoId.current = info ? info.id : null;
    const renameJustClosed = wasRenameOpen.current && !ports.renameOpen;
    wasRenameOpen.current = ports.renameOpen;

    if (previousId !== null && !quickLook && !info) {
      if (returnToPhoto(previousId, quickLookSpot.current, 'nearest')) return;
      const targetIndex = Math.min(focusedIndex.current, ports.shown.length - 1);
      const photo = ports.shown[targetIndex];
      if (photo) {
        setFocusedPhoto(photo.id, targetIndex);
        reveal(targetIndex, true, 'nearest');
      }
      return;
    }

    if (renameJustClosed) {
      const origin = renameOrigin.current;
      renameOrigin.current = null;
      if (origin) {
        const nextIndex = indexById.get(origin.id) ?? -1;
        if (grouped || nextIndex < 0) {
          if (origin.opener?.isConnected) { origin.opener.focus({ preventScroll: true }); return; }
          if (returnToPhoto(origin.id, origin.spot, 'nearest')) return;
        } else {
          if (origin.opener?.isConnected && nextIndex === origin.index && nextIndex >= visibleStart && nextIndex < visibleEnd) {
            origin.opener.focus({ preventScroll: true });
          } else {
            setFocusedPhoto(origin.id, nextIndex);
            reveal(nextIndex, true, 'nearest');
          }
          return;
        }
      }
    }

    const priorTarget = focusedTargetRef.current;
    if (!priorTarget) {
      if (focusedId.current && !indexById.has(focusedId.current) && !allIndexById.has(focusedId.current)) setFocusedPhoto(null, focusedIndex.current);
      return;
    }
    if (priorTarget.isConnected) {
      const id = focusedId.current;
      const nextIndex = id !== null ? indexById.get(id) ?? -1 : -1;
      if (shownChanged && nextIndex >= 0 && nextIndex !== focusedIndex.current && document.activeElement === priorTarget) {
        focusedIndex.current = nextIndex;
        if (nextIndex < visibleStart || nextIndex >= visibleEnd) showTile(priorTarget, 'nearest');
      }
      return;
    }

    focusedTargetRef.current = null;
    const active = document.activeElement;
    const unclaimed = !active || active === document.body || active === document.documentElement;
    const id = focusedId.current;
    if (!unclaimed || quickLook !== null || info !== null || ports.renameOpen || id === null) {
      setGridFocused(false);
      if (id !== null && !indexById.has(id)) setFocusedPhoto(null, focusedIndex.current);
      return;
    }

    // Outside the flat grid (the need-you row, the first row, By Product) the tile that stood beside it takes focus.
    const pane = ports.pane.current;
    const spot = lastProjectTileSpot(pane, id);
    const beside = pane && spot && !projectTileSpotInFlatGrid(spot) ? projectSpotLanding(pane, spot) : null;
    if (beside) { beside.focus({ preventScroll: true }); return; }

    const nextIndex = indexById.get(id) ?? -1;
    if (nextIndex >= 0) {
      if (shownChanged && !didScroll) {
        // A sort-changing edit moved the focused photo outside the window; follow its ID without altering selection.
        setFocusedPhoto(id, nextIndex);
        reveal(nextIndex, true, 'nearest');
        return;
      }
      // Deliberate scrolling moved the window past the focused row; hand focus to a visible tile and keep selection.
      if (visibleFallbackId) {
        const handoff = photoTarget(gridRef.current, visibleFallbackId);
        if (handoff) {
          setFocusedPhoto(visibleFallbackId, indexById.get(visibleFallbackId) ?? 0);
          handoff.focus({ preventScroll: true });
          return;
        }
      }
      setGridFocused(false);
      return;
    }

    const neighborIndex = Math.min(focusedIndex.current, ports.shown.length - 1);
    const neighbor = neighborIndex >= 0 ? ports.shown[neighborIndex] : undefined;
    if (neighbor) {
      setFocusedPhoto(neighbor.id, neighborIndex);
      reveal(neighborIndex, true, 'nearest');
    } else {
      setFocusedPhoto(null, 0);
      setGridFocused(false);
    }
  });
  // Quick Look moves roving focus (pinned, first-row and windowed photos alike). One selected photo follows the photo
  // being looked at, so closing never leaves the actions on another one; a wider selection stays as it is. Selected
  // photos may lie anywhere in the grid, so Up and Down step through them one by one.
  const stepQuickLook = (key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown') => {
    if ((ports.busy && !ports.savingMarks()) || quickLookIndex < 0) return;
    const nextIndex = gridArrowIndex(quickLookIndex, key, quickLookSelection ? 1 : gridColumns(), quickLookPhotos.length);
    const nextPhoto = quickLookPhotos[nextIndex];
    if (!nextPhoto || nextPhoto.id === quickLookId) return;
    setFocusedPhoto(nextPhoto.id, indexById.get(nextPhoto.id) ?? allIndexById.get(nextPhoto.id) ?? nextIndex);
    setQuickLookId(nextPhoto.id);
    if (quickLookId !== null) followQuickLook(quickLookId, nextPhoto.id);
    revealPhotoInPane(nextPhoto.id, false, 'nearest');
  };
  const openInfo = (photo: LibraryDocumentRef) => {
    if (ports.busy) return;
    quickLookSpot.current = lastProjectTileSpot(ports.pane.current, photo.id);
    setFocusedPhoto(photo.id, indexById.get(photo.id) ?? allIndexById.get(photo.id) ?? -1);
    setInfoId(photo.id);
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, photo: LibraryDocumentRef) => {
    const key = event.key;
    if ((ports.busy && !(isGridReviewKey(key) && ports.savingMarks())) || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' ', 'Enter', 'F2', 'Delete', 'Backspace', 'i', 'I', '0', '1', '2', '3', '4', '5', 'p', 'P', 'x', 'X', 'u', 'U'].includes(key)) return;
    event.preventDefault(); event.stopPropagation();
    const index = allIndexById.get(photo.id) ?? -1;
    if (key.startsWith('Arrow')) {
      if (index >= 0) focusPhoto(gridArrowIndex(index, key, gridColumns(), allShown.length), event.shiftKey, photo.id);
    } else if (key === 'Home' || key === 'End') {
      if (allShown.length > 0) focusPhoto(key === 'Home' ? 0 : allShown.length - 1, event.shiftKey, photo.id);
    } else if (key === ' ') {
      setFocusedPhoto(photo.id, indexById.get(photo.id) ?? index);
      if (ports.selecting) ports.toggle(photo.id);
      else {
        quickLookSpot.current = lastProjectTileSpot(ports.pane.current, photo.id);
        setQuickLookId(photo.id);
      }
    }
    else if (key === 'Enter') ports.open(photo, event.currentTarget);
    else if (key === 'F2') beginRename(photo, ports.selected.has(photo.id) ? ports.selectedPhotos() : [photo]);
    else if (key === 'Delete' || key === 'Backspace') { if (!event.repeat) ports.remove(ports.selected.has(photo.id) ? ports.selectedPhotos() : [photo]); }
    else if (key === 'i' || key === 'I') { if (!event.repeat) openInfo(photo); }
    else if (/^[0-5]$/u.test(key)) ports.rate(photo, key === '0' ? null : Number(key));
    else {
      const lower = key.toLowerCase();
      ports.flag(photo, lower === 'p' ? 'pick' : lower === 'x' ? 'reject' : null);
    }
  };
  // One tile carries tabIndex 0. When focus is outside the grid and the roving target sits outside the visible
  // viewport (in overscan or unmounted), a visible tile takes the stop so Tab re-entry never scrolls backward.
  const roving = activeId ?? focusedId.current;
  const rovingIndex = roving !== null ? indexById.get(roving) ?? -1 : -1;
  const keepMountedRoving = gridFocused && rovingIndex >= start && rovingIndex < end;
  const keepVisibleRoving = rovingIndex >= visibleStart && rovingIndex < visibleEnd;
  const tabStopId = keepMountedRoving || keepVisibleRoving ? roving : visibleFallbackId;
  const effectiveScope = useMemo(() => ({ ...scope, square: effectiveSquare }), [scope, effectiveSquare]);
  return {
    gridRef, scope: effectiveScope, size,
    setSize: (next: number) => { keepPlace(); setScope(current => ({ ...current, size: next })); },
    setSquare: (square: boolean) => { keepPlace(); setScope(current => ({ ...current, square, squareExplicit: true })); },
    setGroupByProduct: (groupByProduct: boolean) => setScope(current => ({ ...current, groupByProduct })),
    setSort: (sort: typeof scope.sort) => setScope(current => ({ ...current, sort })),
    onScroll: () => {
      const pane = ports.pane.current;
      if (!pane || pendingRestore.current !== null) return;
      scrollTop.current = pane.scrollTop;
      if (syncViewport()) scrolledRef.current = true;
      // Persisting reads and rewrites the whole saved view, so it waits for the scroll to settle.
      if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
      const projectId = ports.projectId;
      persistTimer.current = window.setTimeout(() => {
        persistTimer.current = null;
        writeProjectGridView(projectId, { scrollTop: scrollTop.current });
      }, 150);
    },
    /** The mounted slice of the shown photos, with the padding that stands in for the rows above and below it. */
    window: { items, start, paddingTop, paddingBottom, columns },
    scrollPending,
    notifyGroupedReady,
    tabStopId,
    /** Scrolls a shown photo into view even when its row is not mounted yet. */
    revealPhoto,
    /** Scrolls a shown photo to the top of the view and focuses it, without selecting it. A saved scroll still waiting to be restored gives way. */
    landOnPhoto,
    /** Photos of the flat grid whose tile a selection box touches, mounted or not. */
    photosInBox: (box: MarqueeBox): readonly string[] => {
      const pane = ports.pane.current;
      const element = gridRef.current;
      const { layout: current, shown } = latest.current;
      if (!pane || !element || !current) return [];
      const paneRect = pane.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const left = rect.left - paneRect.left - pane.clientLeft + pane.scrollLeft;
      const top = rect.top - paneRect.top - pane.clientTop + pane.scrollTop;
      return projectGridIndexesInBox(current, shown.length, element.clientWidth,
        { left: box.left - left, right: box.right - left, top: box.top - top, bottom: box.bottom - top }).map(index => shown[index]!.id);
    },
    isRevealing: (id: string) => pendingReveal.current?.id === id,
    beginRename,
    returnToPhoto,
    quickLook,
    quickLookIndex,
    quickLookCount: quickLookPhotos.length,
    quickLookSelection,
    openQuickLook: (photo: LibraryDocumentRef) => {
      if (ports.busy) return;
      quickLookSpot.current = lastProjectTileSpot(ports.pane.current, photo.id);
      setFocusedPhoto(photo.id, indexById.get(photo.id) ?? allIndexById.get(photo.id) ?? -1);
      setQuickLookId(photo.id);
    },
    stepQuickLook,
    closeQuickLook: () => setQuickLookId(null),
    info,
    openInfo,
    closeInfo,
    keyDown,
    focus: (id: string, target: HTMLButtonElement) => {
      focusedTargetRef.current = target;
      scrolledRef.current = false;
      setGridFocused(current => (current ? current : true));
      setFocusedPhoto(id, indexById.get(id) ?? allIndexById.get(id) ?? -1);
    },
    blur: (event: FocusEvent<HTMLButtonElement>) => {
      if (!event.currentTarget.isConnected) return;
      const next = event.relatedTarget;
      if (next instanceof HTMLElement && next.hasAttribute('data-project-photo-target')) return;
      focusedTargetRef.current = null;
      setGridFocused(current => (current ? false : current));
    },
  };
}
