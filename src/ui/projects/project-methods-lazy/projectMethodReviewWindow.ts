/**
 * Pure row-windowing math for `LookResultsReview` prepared sections (Ready, Kept, Undone).
 *
 * Mounts only whole grid rows intersecting the scroll viewport plus overscan so large catalogues
 * (300–500+ photos) avoid mounting hundreds of card shells while keeping CSS grid columns aligned
 * via top/bottom padding on the `<ul>`. Zero-height viewports (jsdom tests) stay unwindowed.
 * Need a check and the project page's Need-you line reuse the same math and the DOM helpers at the end.
 */

/** Sections with this many rows or fewer mount directly without windowing. */
export const REVIEW_WINDOW_THRESHOLD = 48;
/** Whole grid rows mounted above and below the scroll viewport. */
export const REVIEW_WINDOW_OVERSCAN_ROWS = 2;
/** Matches `gap-2` on the Storefront Grid `<ul>`. */
export const REVIEW_STOREFRONT_GAP = 8;
/** Matches `gap-3` on the Before/After card `<ul>`. */
export const REVIEW_CARD_GAP = 12;
/** Matches `minmax(min(100%, 520px), 1fr)` on the Before/After card `<ul>`. */
export const REVIEW_CARD_MIN_WIDTH = 520;
/** Initial estimated row height before a card measures via ResizeObserver. */
export const REVIEW_STOREFRONT_ESTIMATED_HEIGHT = 216;
/** So few photos get larger tiles: in rows of six they would leave most of the window empty. */
const STOREFRONT_LARGE_TILES = 8;

/** The grid's columns; `reviewSectionColumns` counts the same ones for the window of mounted rows. */
export const storefrontColumnsClass = (photos: number): string => (photos <= 3 ? 'grid-cols-3'
  : photos <= STOREFRONT_LARGE_TILES ? 'grid-cols-3 md:grid-cols-4' : 'grid-cols-3 md:grid-cols-4 lg:grid-cols-6');
export const REVIEW_CARD_ESTIMATED_HEIGHT = 280;

export interface ReviewWindowViewport {
  readonly width: number;
  readonly top: number;
  readonly height: number;
  readonly columns: number;
}

export interface ReviewWindowLayout {
  readonly columns: number;
  readonly rows: number;
  readonly gap: number;
  /** `offsets[r]` is row `r`'s top from the list top; `offsets[rows]` is full height plus one gap. */
  readonly offsets: Float64Array;
}

export interface ReviewWindowRange {
  readonly startRow: number;
  readonly endRow: number;
  readonly firstVisibleRow: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly paddingTop: number;
  readonly paddingBottom: number;
}

/** True only when a section is large enough to benefit and the scroll container has real layout. */
export function shouldWindowReviewSection(
  itemCount: number,
  viewport: Pick<ReviewWindowViewport, 'width' | 'height'> | null,
): boolean {
  return itemCount > REVIEW_WINDOW_THRESHOLD && viewport !== null && viewport.width > 0 && viewport.height > 0;
}

/**
 * Column count matching `LookResultsReview`'s `<ul>` grid classes:
 * - Storefront Grid: `grid-cols-3 md:grid-cols-4 lg:grid-cols-6` (Tailwind `md` = 768, `lg` = 1024)
 * - Before/After cards: `grid-cols-[repeat(auto-fill,minmax(min(100%,520px),1fr))]` with `gap-3` (12 px)
 */
export function reviewSectionColumns(
  containerWidth: number,
  storefront: boolean,
  viewportWidth = containerWidth,
  photos = Infinity,
): number {
  if (storefront) {
    if (photos <= 3) return 3;
    if (viewportWidth >= 1024 && photos > STOREFRONT_LARGE_TILES) return 6;
    if (viewportWidth >= 768) return 4;
    return 3;
  }
  if (containerWidth <= 0) return 1;
  const minTrack = Math.min(containerWidth, REVIEW_CARD_MIN_WIDTH);
  return Math.max(1, Math.floor((containerWidth + REVIEW_CARD_GAP) / (minTrack + REVIEW_CARD_GAP)));
}

/**
 * Builds cumulative row offsets from measured per-ordinal card heights, falling back to
 * `defaultRowHeight` for unmeasured rows. Variable-height rows (e.g. error/refusal notes or
 * expanded details) use the tallest measured card in that row.
 */
export function buildReviewWindowLayout(
  ordinals: readonly number[],
  columns: number,
  defaultRowHeight: number,
  gap: number,
  measuredHeights?: ReadonlyMap<number, number>,
): ReviewWindowLayout {
  const safeColumns = Math.max(1, columns);
  const rows = Math.ceil(ordinals.length / safeColumns);
  const offsets = new Float64Array(rows + 1);
  for (let row = 0; row < rows; row += 1) {
    let height = 0;
    if (measuredHeights && measuredHeights.size > 0) {
      const end = Math.min(ordinals.length, (row + 1) * safeColumns);
      for (let i = row * safeColumns; i < end; i += 1) {
        const measured = measuredHeights.get(ordinals[i]!);
        if (measured !== undefined && Number.isFinite(measured) && measured > height) height = measured;
      }
    }
    offsets[row + 1] = offsets[row]! + (height > 0 ? height : defaultRowHeight) + gap;
  }
  return { columns: safeColumns, rows, gap, offsets };
}

/** First row whose offset is strictly greater than `y`. */
function rowAfter(offsets: Float64Array, rows: number, y: number): number {
  let low = 0;
  let high = rows + 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (offsets[mid]! > y) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** Computes the mounted row/index slice and padding offsets for `[viewportTop, viewportTop + viewportHeight)`. */
export function computeReviewWindowRange(
  layout: ReviewWindowLayout,
  itemCount: number,
  viewportTop: number,
  viewportHeight: number,
  overscan = REVIEW_WINDOW_OVERSCAN_ROWS,
): ReviewWindowRange {
  if (layout.rows === 0 || itemCount === 0) {
    return { startRow: 0, endRow: 0, firstVisibleRow: 0, startIndex: 0, endIndex: 0, paddingTop: 0, paddingBottom: 0 };
  }
  const firstVisibleRow = Math.min(layout.rows - 1, Math.max(0, rowAfter(layout.offsets, layout.rows, viewportTop) - 1));
  const lastVisibleRow = Math.max(firstVisibleRow + 1, Math.min(layout.rows, rowAfter(layout.offsets, layout.rows, viewportTop + viewportHeight - 1)));
  const startRow = Math.max(0, firstVisibleRow - overscan);
  const endRow = Math.min(layout.rows, lastVisibleRow + overscan);
  const startIndex = startRow * layout.columns;
  const endIndex = Math.min(itemCount, endRow * layout.columns);
  const paddingTop = layout.offsets[startRow]!;
  const paddingBottom = Math.max(0, layout.offsets[layout.rows]! - layout.offsets[endRow]!);
  return { startRow, endRow, firstVisibleRow, startIndex, endIndex, paddingTop, paddingBottom };
}

/**
 * Computes the `scrollTop` on the scroll host needed to bring item `index` into view.
 * Returns `null` when `block === 'nearest'` and the row is already inside `[currentScrollTop + insetTop, currentScrollTop + viewportHeight]`.
 */
export function reviewRowScrollTarget(
  layout: ReviewWindowLayout,
  index: number,
  listTopInScrollHost: number,
  viewportHeight: number,
  currentScrollTop: number,
  block: 'nearest' | 'start' | 'center' = 'nearest',
  insetTop = 0,
): number | null {
  if (layout.rows === 0 || index < 0) return null;
  const row = Math.min(layout.rows - 1, Math.floor(index / layout.columns));
  const rowTop = listTopInScrollHost + layout.offsets[row]!;
  const rowBottom = listTopInScrollHost + layout.offsets[row + 1]! - layout.gap;
  const visibleTop = currentScrollTop + insetTop;
  const visibleBottom = currentScrollTop + viewportHeight;
  if (block === 'nearest' && rowTop >= visibleTop && rowBottom <= visibleBottom) return null;
  if (block === 'center') return Math.max(0, Math.round((rowTop + rowBottom - insetTop - viewportHeight) / 2));
  if (block === 'start' || rowTop < visibleTop) return Math.max(0, Math.round(rowTop - insetTop));
  return Math.max(0, Math.round(rowBottom - viewportHeight));
}

// ── Shared DOM helpers for windowed lists outside Review (Need a check, the project page's Need-you line) ──

const windowResizeWatches = new Map<Element, Set<(entry: ResizeObserverEntry) => void>>();
let sharedWindowResizeObserver: ResizeObserver | null = null;

/** One ResizeObserver shared by every watch; released when the last watch ends. */
export function observeReviewWindowResize(
  element: Element,
  onResize: (entry: ResizeObserverEntry) => void,
  options?: ResizeObserverOptions,
): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  sharedWindowResizeObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const listeners = windowResizeWatches.get(entry.target);
      if (!listeners) continue;
      for (const listener of [...listeners]) listener(entry);
    }
  });
  let listeners = windowResizeWatches.get(element);
  if (!listeners) {
    listeners = new Set();
    windowResizeWatches.set(element, listeners);
    sharedWindowResizeObserver.observe(element, options);
  }
  listeners.add(onResize);
  return () => {
    const current = windowResizeWatches.get(element);
    if (!current) return;
    current.delete(onResize);
    if (current.size === 0) {
      windowResizeWatches.delete(element);
      sharedWindowResizeObserver?.unobserve?.(element);
      if (windowResizeWatches.size === 0) {
        sharedWindowResizeObserver?.disconnect();
        sharedWindowResizeObserver = null;
      }
    }
  };
}

/** The nearest ancestor (or the element itself) that scrolls vertically, else the document root. */
export function findReviewWindowScrollHost(start: HTMLElement | null): HTMLElement | null {
  let scrollHost: HTMLElement | null = start;
  while (scrollHost?.parentElement && !/(auto|scroll)/u.test(getComputedStyle(scrollHost).overflowY)) {
    scrollHost = scrollHost.parentElement;
  }
  return scrollHost;
}

export function isReviewWindowDocumentHost(element: HTMLElement): boolean {
  return element === document.documentElement || element === document.body;
}
