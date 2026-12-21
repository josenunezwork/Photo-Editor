/**
 * Row-windowing math (pure) and the one shared ResizeObserver for `AskSetReviewSurface`'s `[data-ask-set-grid]`.
 *
 * Mounts only whole grid rows intersecting the scroll container's viewport plus overscan so
 * 100–500 photo Ask sets keep preparation ticks, Skip/Keep clicks, and scrolling fast while
 * preserving exact CSS grid columns via top/bottom padding. Zero-height jsdom containers stay unwindowed.
 */

/** Grids with this many tiles or fewer mount directly without windowing. */
export const ASK_SET_GRID_WINDOW_THRESHOLD = 48;
/** Whole grid rows mounted above and below the viewport. */
export const ASK_SET_GRID_OVERSCAN_ROWS = 2;
/** Matches `gap-3` (12 px) on the grid container. */
export const ASK_SET_GRID_GAP = 12;
/** Matches `gap-1` (4 px) on the inline (Ask column) list, whose 56 px rows read as one list. */
export const ASK_SET_GRID_INLINE_GAP = 4;
/** Matches `minmax(240px, 1fr)` on the non-inline grid container. */
export const ASK_SET_GRID_MIN_TILE_WIDTH = 240;
/** Default estimated tile height before a card measures via ResizeObserver: a 240 px tile's one 4:3 After picture is about 160 px. */
export const ASK_SET_GRID_ESTIMATED_HEIGHT = 340;
/** A compact hub row (`AskSetReviewSurface` inline, plain draft or kept photo): `h-14`, one 56 x 42 px After thumbnail. */
export const ASK_SET_GRID_COMPACT_ROW_HEIGHT = 56;
/** Extra estimated height for tiles showing an engine question form or whole-photo prompt before measurement. */
export const ASK_SET_GRID_QUESTION_EXTRA_HEIGHT = 84;
/** A run heading's own full-width grid row: `h-6` (24 px), plus the grid gap like any row. */
export const ASK_SET_GRID_HEADING_HEIGHT = 24;

export interface AskSetGridViewport {
  readonly width: number;
  readonly top: number;
  readonly height: number;
  readonly columns: number;
}

export interface AskSetGridLayout {
  readonly columns: number;
  readonly rows: number;
  readonly gap: number;
  /** `offsets[r]` is row `r`'s top from grid top; `offsets[rows]` is full height plus one gap. */
  readonly offsets: Float64Array;
  /**
   * `rowStart[r]` is the index of the first tile at or after row `r`; `rowStart[rows]` is the tile count. A run starts
   * a fresh row, so a run's last row can be short and `index / columns` is not a tile's row: read `tileRow`.
   */
  readonly rowStart: Int32Array;
  /** 1 where row `r` is a run heading (no tiles), 0 for a row of tiles. */
  readonly headingRow: Uint8Array;
  /** `tileRow[i]` is the row holding tile `i`. */
  readonly tileRow: Int32Array;
}

export interface AskSetGridRange {
  readonly startRow: number;
  readonly endRow: number;
  readonly firstVisibleRow: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly paddingTop: number;
  readonly paddingBottom: number;
}

/** True only when the set is large enough to benefit and the grid scroll pane has real layout. */
export function shouldWindowAskSetGrid(
  tileCount: number,
  viewport: Pick<AskSetGridViewport, 'width' | 'height'> | null,
): boolean {
  return tileCount > ASK_SET_GRID_WINDOW_THRESHOLD && viewport !== null && viewport.width > 0 && viewport.height > 0;
}

/**
 * Column count matching `AskSetReviewSurface`'s grid class:
 * - `inline`: `grid-cols-1`
 * - non-inline: `grid-cols-[repeat(auto-fill,minmax(240px,1fr))]` with `gap-3` (12 px)
 */
export function askSetGridColumns(containerWidth: number, inline: boolean): number {
  if (inline || containerWidth <= 0) return 1;
  return Math.max(1, Math.floor((containerWidth + ASK_SET_GRID_GAP) / (ASK_SET_GRID_MIN_TILE_WIDTH + ASK_SET_GRID_GAP)));
}

/**
 * One row's height: its tallest measured tile, or `defaultRowHeight` when none is measured (or
 * `ASK_SET_GRID_COMPACT_ROW_HEIGHT` when every tile in it is a compact row); a row holding an
 * unmeasured tile with an engine question keeps room for the question. The layout and the scroll correction for a
 * tile measured above the viewport both read this, so the two cannot disagree about how far a row moved.
 */
export function askSetGridRowHeight(
  tileIds: readonly string[],
  start: number,
  end: number,
  defaultRowHeight = ASK_SET_GRID_ESTIMATED_HEIGHT,
  measuredHeights?: ReadonlyMap<string, number>,
  tallTileIds?: ReadonlySet<string>,
  compactTileIds?: ReadonlySet<string>,
): number {
  let height = 0;
  let hasTallUnmeasured = false;
  let allCompact = true;
  for (let i = start; i < Math.min(tileIds.length, end); i += 1) {
    const id = tileIds[i]!;
    if (!compactTileIds?.has(id)) allCompact = false;
    const measured = measuredHeights?.get(id);
    if (measured !== undefined && Number.isFinite(measured) && measured > height) height = measured;
    else if (measured === undefined && tallTileIds?.has(id)) hasTallUnmeasured = true;
  }
  if (height <= 0 && allCompact && !hasTallUnmeasured && Math.min(tileIds.length, end) > start) return ASK_SET_GRID_COMPACT_ROW_HEIGHT;
  return height > 0
    ? Math.max(height, hasTallUnmeasured ? defaultRowHeight + ASK_SET_GRID_QUESTION_EXTRA_HEIGHT : height)
    : defaultRowHeight + (hasTallUnmeasured ? ASK_SET_GRID_QUESTION_EXTRA_HEIGHT : 0);
}

/**
 * Builds cumulative row offsets from measured per-tile heights, falling back to `defaultRowHeight`
 * (plus `ASK_SET_GRID_QUESTION_EXTRA_HEIGHT` when a tile in that row has an active engine question).
 * `runLengths` splits the tiles into runs that each draw a heading row and start on a fresh row, as the grid's
 * full-width headings force; without it the tiles are one run with no heading.
 */
export function buildAskSetGridLayout(
  tileIds: readonly string[],
  columns: number,
  defaultRowHeight = ASK_SET_GRID_ESTIMATED_HEIGHT,
  gap = ASK_SET_GRID_GAP,
  measuredHeights?: ReadonlyMap<string, number>,
  tallTileIds?: ReadonlySet<string>,
  runLengths?: readonly number[],
  compactTileIds?: ReadonlySet<string>,
): AskSetGridLayout {
  const safeColumns = Math.max(1, columns);
  const runs = (runLengths ?? [tileIds.length]).filter(length => length > 0);
  const headed = runLengths !== undefined;
  const rows = runs.reduce((sum, length) => sum + Math.ceil(length / safeColumns) + (headed ? 1 : 0), 0);
  const offsets = new Float64Array(rows + 1);
  const rowStart = new Int32Array(rows + 1);
  const headingRow = new Uint8Array(rows);
  const tileRow = new Int32Array(tileIds.length);
  let row = 0;
  let index = 0;
  for (const length of runs) {
    if (headed) {
      rowStart[row] = index;
      headingRow[row] = 1;
      offsets[row + 1] = offsets[row]! + ASK_SET_GRID_HEADING_HEIGHT + gap;
      row += 1;
    }
    const runEnd = Math.min(tileIds.length, index + length);
    while (index < runEnd) {
      const end = Math.min(runEnd, index + safeColumns);
      rowStart[row] = index;
      tileRow.fill(row, index, end);
      offsets[row + 1] = offsets[row]! + askSetGridRowHeight(tileIds, index, end, defaultRowHeight, measuredHeights, tallTileIds, compactTileIds) + gap;
      row += 1;
      index = end;
    }
  }
  rowStart[rows] = tileIds.length;
  return { columns: safeColumns, rows, gap, offsets, rowStart, headingRow, tileRow };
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
export function computeAskSetGridRange(
  layout: AskSetGridLayout,
  tileCount: number,
  viewportTop: number,
  viewportHeight: number,
  overscan = ASK_SET_GRID_OVERSCAN_ROWS,
): AskSetGridRange {
  if (layout.rows === 0 || tileCount === 0) {
    return { startRow: 0, endRow: 0, firstVisibleRow: 0, startIndex: 0, endIndex: 0, paddingTop: 0, paddingBottom: 0 };
  }
  const firstVisibleRow = Math.min(layout.rows - 1, Math.max(0, rowAfter(layout.offsets, layout.rows, viewportTop) - 1));
  const lastVisibleRow = Math.max(firstVisibleRow + 1, Math.min(layout.rows, rowAfter(layout.offsets, layout.rows, viewportTop + viewportHeight - 1)));
  const startRow = Math.max(0, firstVisibleRow - overscan);
  const endRow = Math.min(layout.rows, lastVisibleRow + overscan);
  const startIndex = layout.rowStart[startRow]!;
  const endIndex = Math.min(tileCount, layout.rowStart[endRow]!);
  const paddingTop = layout.offsets[startRow]!;
  const paddingBottom = Math.max(0, layout.offsets[layout.rows]! - layout.offsets[endRow]!);
  return { startRow, endRow, firstVisibleRow, startIndex, endIndex, paddingTop, paddingBottom };
}

/**
 * Computes the `scrollTop` on `[data-ask-set-grid]` needed to bring tile `index` into view.
 * Returns `null` when `block === 'nearest'` and the row is already fully visible.
 */
export function askSetRowScrollTarget(
  layout: AskSetGridLayout,
  index: number,
  gridOffsetTop: number,
  viewportHeight: number,
  currentScrollTop: number,
  block: 'nearest' | 'start' | 'center' = 'nearest',
): number | null {
  if (layout.rows === 0 || index < 0) return null;
  const row = layout.tileRow[Math.min(layout.tileRow.length - 1, index)] ?? 0;
  const rowTop = gridOffsetTop + layout.offsets[row]!;
  const rowBottom = gridOffsetTop + layout.offsets[row + 1]! - layout.gap;
  const visibleTop = currentScrollTop;
  const visibleBottom = currentScrollTop + viewportHeight;
  if (block === 'nearest' && rowTop >= visibleTop && rowBottom <= visibleBottom) return null;
  if (block === 'center') return Math.max(0, Math.round((rowTop + rowBottom - viewportHeight) / 2));
  // A run's first row scrolled to from below arrives with its heading; a row already in view never moves for it.
  const headingTop = row > 0 && layout.headingRow[row - 1] === 1 ? gridOffsetTop + layout.offsets[row - 1]! : rowTop;
  if (block === 'start' || rowTop < visibleTop) return Math.max(0, Math.round(headingTop));
  return Math.max(0, Math.round(rowBottom - viewportHeight));
}

// One shared ResizeObserver serves the windowed Ask Set grid container and mounted tiles,
// releasing itself when the last watch unmounts so tests stubbing ResizeObserver get fresh instances.
const askSetResizeWatches = new Map<Element, Set<(entry: ResizeObserverEntry) => void>>();
let sharedAskSetResizeObserver: ResizeObserver | null = null;

export function observeAskSetResize(element: Element, onResize: (entry: ResizeObserverEntry) => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  sharedAskSetResizeObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const listeners = askSetResizeWatches.get(entry.target);
      if (!listeners) continue;
      for (const listener of [...listeners]) listener(entry);
    }
  });
  let listeners = askSetResizeWatches.get(element);
  if (!listeners) {
    listeners = new Set();
    askSetResizeWatches.set(element, listeners);
    sharedAskSetResizeObserver.observe(element);
  }
  listeners.add(onResize);
  return () => {
    const current = askSetResizeWatches.get(element);
    if (!current) return;
    current.delete(onResize);
    if (current.size === 0) {
      askSetResizeWatches.delete(element);
      sharedAskSetResizeObserver?.unobserve?.(element);
      if (askSetResizeWatches.size === 0) {
        sharedAskSetResizeObserver?.disconnect();
        sharedAskSetResizeObserver = null;
      }
    }
  };
}
