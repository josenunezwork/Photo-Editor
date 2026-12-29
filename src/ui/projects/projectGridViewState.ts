import { isRecord } from '@/lib/guards';
import { storedText, storeText } from '@/lib/platform/storedList';
import type { DocumentSortOrder } from './browserModel';
import { arrivalScrollTop, PROJECT_GRID_VIEW_STORAGE_PREFIX } from './projectGridScrollState';
import { EMPTY_PROJECT_PHOTO_QUERY, type ProjectPhotoQuery } from './projectPhotoQueryModel';

export interface ProjectGridViewState {
  query: ProjectPhotoQuery;
  expanded: boolean;
  sort: DocumentSortOrder;
  selected: string[];
  selectionMode: boolean;
  scrollTop: number;
  size: number;
  square: boolean;
  squareExplicit?: boolean;
  groupByProduct: boolean;
  groupSimilarShots: boolean;
  dismissedNewLookPhotos?: string;
  cullPhotoId?: string;
}
const PREFIX = PROJECT_GRID_VIEW_STORAGE_PREFIX;
const defaults = (): ProjectGridViewState => ({ query: { ...EMPTY_PROJECT_PHOTO_QUERY }, expanded: false,
  sort: 'added', selected: [], selectionMode: false, scrollTop: 0, size: 1, square: false, groupByProduct: false, groupSimilarShots: false });

/** True when at least 60% of valid-dimension photos are roughly square (0.9 <= w / h <= 1.1). */
export function isMostlySquareProject(
  photos: readonly { readonly width: number; readonly height: number }[],
): boolean {
  let valid = 0;
  let squareCount = 0;
  for (const photo of photos) {
    if (!Number.isFinite(photo.width) || !Number.isFinite(photo.height) || photo.width <= 0 || photo.height <= 0) {
      continue;
    }
    valid += 1;
    const aspect = photo.width / photo.height;
    if (aspect >= 0.9 && aspect <= 1.1) squareCount += 1;
  }
  return valid > 0 && squareCount / valid >= 0.6;
}

/** This projection contains local view preferences only, never file handles or image bytes. */
export function readProjectGridView(projectId: string): ProjectGridViewState {
  const state = defaults();
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREFIX + projectId) ?? 'null');
    if (!value || typeof value !== 'object') return state;
    const saved = value as Record<string, unknown>;
    if (['added', 'capture', 'rating', 'title'].includes(String(saved.sort))) state.sort = saved.sort as DocumentSortOrder;
    if (Array.isArray(saved.selected)) state.selected = saved.selected.filter((id): id is string => typeof id === 'string' && id.length <= 256).slice(0, 10000);
    state.scrollTop = arrivalScrollTop(projectId, saved.scrollTop);
    if (saved.size === 0 || saved.size === 1 || saved.size === 2) state.size = saved.size;
    if (typeof saved.dismissedNewLookPhotos === 'string' && /^[0-9a-f]{64}$/.test(saved.dismissedNewLookPhotos)) state.dismissedNewLookPhotos = saved.dismissedNewLookPhotos;
    if (typeof saved.cullPhotoId === 'string' && saved.cullPhotoId.length <= 256) state.cullPhotoId = saved.cullPhotoId;
    for (const key of ['expanded', 'square', 'selectionMode', 'groupByProduct', 'groupSimilarShots'] as const) if (typeof saved[key] === 'boolean') state[key] = saved[key];
    if (state.groupSimilarShots) state.groupByProduct = false;
    if (typeof saved.squareExplicit === 'boolean') state.squareExplicit = saved.squareExplicit;
    else if (saved.square === true) state.squareExplicit = true;
    if (saved.query && typeof saved.query === 'object') {
      const query = saved.query as Record<string, unknown>;
      for (const key of Object.keys(state.query) as (keyof ProjectPhotoQuery)[]) {
        const candidate = query[key];
        if ((key === 'rating' && typeof candidate === 'number') || typeof candidate === typeof state.query[key]) Object.assign(state.query, { [key]: typeof candidate === 'string' ? candidate.slice(0, 512) : candidate });
      }
      if (!['any', 'pick', 'reject', 'unflagged'].includes(state.query.flag)) state.query.flag = 'any';
      if (!['any', 'unrated', 1, 2, 3, 4, 5].includes(state.query.rating)) state.query.rating = 'any';
      if (!['any', 'known', 'unknown'].includes(state.query.capture)) state.query.capture = 'any';
      if (!['any', 'under-500', 'under-1000', '1000-or-larger'].includes(state.query.size)) state.query.size = 'any';
      if (!['any', 'square', 'wide', 'tall'].includes(state.query.shape)) state.query.shape = 'any';
      if (!['any', 'kept', 'ready', 'held', 'needs-check', 'fixed', 'none', 'left-alone'].includes(state.query.lookState)) state.query.lookState = 'any';
      if (!['any', 'snapshot', 'handle', 'remote-pending', 'remote-handle'].includes(state.query.source)) state.query.source = 'any';
      if (!['any', 'editable', 'flattened', 'unspecified'].includes(state.query.structure)) state.query.structure = 'any';
      if (!['any', 'recorded', 'none'].includes(state.query.versions)) state.query.versions = 'any';
      // Transient browser <input type="date"> validity flags belong only to the live typing session.
      state.query.fromInvalid = false;
      state.query.toInvalid = false;
    }
  } catch { /* View persistence is optional when local storage is unavailable. */ }
  return state;
}

export function writeProjectGridView(projectId: string, patch: Partial<ProjectGridViewState>): void {
  {
    const next: ProjectGridViewState = { ...readProjectGridView(projectId), ...patch };
    if ('square' in patch && typeof patch.square === 'boolean' && patch.squareExplicit === undefined) {
      next.squareExplicit = true;
    }
    const persistedQuery: Partial<ProjectPhotoQuery> = { ...next.query };
    delete persistedQuery.fromInvalid;
    delete persistedQuery.toInvalid;
    // Beside what a newer version stored for this project.
    let stored: unknown = null;
    try { stored = JSON.parse(storedText(PREFIX + projectId) ?? 'null'); } catch { /* Damaged: written anew. */ }
    storeText(PREFIX + projectId, JSON.stringify({ ...isRecord(stored) ? stored : {}, ...next, query: persistedQuery }));
  }
}

export const PROJECT_GRID_SIZES = [
  { width: 132, height: 108 }, { width: 172, height: 140 }, { width: 236, height: 188 },
] as const;

/** Up in the first row and Down in the last stay put; Down onto a short last row takes its last photo. */
export function gridArrowIndex(index: number, key: string, columns: number, count: number): number {
  if (key === 'ArrowUp' && index < columns) return index;
  if (key === 'ArrowDown' && Math.floor(index / columns) === Math.floor((count - 1) / columns)) return index;
  const delta = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : key === 'ArrowDown' ? columns : key === 'ArrowUp' ? -columns : 0;
  return Math.max(0, Math.min(count - 1, index + delta));
}

// ── Row windowing ────────────────────────────────────────────────────────────
// A project can hold thousands of photos, so the grid mounts only the rows near the scroll pane's viewport and
// stands the rest in with padding. Rows are whole: the first mounted tile always starts a row, so CSS grid places
// every mounted tile in the same column it would occupy if all were mounted.

/** Matches the grid's `gap-2`; the column count and row offsets depend on it. */
export const PROJECT_GRID_GAP = 8;
/** Rows mounted beyond each edge of the viewport, so arrow keys and short scrolls land on mounted tiles. */
export const PROJECT_GRID_OVERSCAN_ROWS = 2;
/** Tiles mounted while the grid has no measured size because the page has no layout. */
export const PROJECT_GRID_UNMEASURED_TILES = 96;
/**
 * Tiles in the very first commit, which is measured and replaced before it is painted: enough to measure one tile, and
 * no more, because each one mounted past the window reads and decodes a thumbnail nobody sees.
 */
export const PROJECT_GRID_FIRST_TILES = 6;
/** A tile is its thumbnail box, a 1px border on each side and the 28px title row. */
const TILE_CHROME = 30;
/** The triage reason under a thumbnail is a fixed two-line box (`h-10`), so a reasoned row grows by a known height. */
export const PROJECT_GRID_REASON_HEIGHT = 40;

export interface ProjectGridLayout {
  readonly columns: number;
  readonly rows: number;
  /** `offsets[row]` is the row's top from the grid's top edge; `offsets[rows]` is the full height plus one gap. */
  readonly offsets: Float64Array;
}

export interface ProjectGridRange { readonly startRow: number; readonly endRow: number }

/** The count CSS `repeat(auto-fill, minmax(min, 1fr))` produces for this content width. */
export function projectGridColumns(width: number, minTileWidth: number, gap = PROJECT_GRID_GAP): number {
  return Math.max(1, Math.floor((width + gap) / (minTileWidth + gap)));
}

/** The tile height before one has been measured: the thumbnail box is fixed, or square to the column width. */
export function estimatedProjectGridTileHeight(thumbnailHeight: number, square: boolean, width: number, columns: number, gap = PROJECT_GRID_GAP): number {
  const columnWidth = (width - gap * (columns - 1)) / columns;
  return (square ? columnWidth - 2 : thumbnailHeight) + TILE_CHROME;
}

export function projectGridLayout(
  shown: readonly { readonly id: string }[],
  reasons: ReadonlyMap<string, unknown>,
  columns: number,
  tileHeight: number,
  reasonHeight: number,
  gap = PROJECT_GRID_GAP,
): ProjectGridLayout {
  const rows = Math.ceil(shown.length / columns);
  const offsets = new Float64Array(rows + 1);
  for (let row = 0; row < rows; row += 1) {
    let reasoned = false;
    if (reasons.size > 0) {
      const end = Math.min(shown.length, (row + 1) * columns);
      for (let index = row * columns; index < end && !reasoned; index += 1) reasoned = reasons.has(shown[index].id);
    }
    offsets[row + 1] = offsets[row] + tileHeight + (reasoned ? reasonHeight : 0) + gap;
  }
  return { columns, rows, offsets };
}

/** First row whose offset is greater than `y`, by binary search over the ascending offsets. */
function rowAfter(offsets: Float64Array, rows: number, y: number): number {
  let low = 0;
  let high = rows + 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (offsets[middle] > y) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** Rows to mount for a viewport `[top, top + height)` given in the grid's own coordinates. */
export function projectGridRange(layout: ProjectGridLayout, top: number, height: number, overscan = PROJECT_GRID_OVERSCAN_ROWS): ProjectGridRange {
  if (layout.rows === 0) return { startRow: 0, endRow: 0 };
  const first = Math.min(layout.rows - 1, Math.max(0, rowAfter(layout.offsets, layout.rows, top) - 1));
  const last = Math.max(first + 1, Math.min(layout.rows, rowAfter(layout.offsets, layout.rows, top + height - 1)));
  return { startRow: Math.max(0, first - overscan), endRow: Math.min(layout.rows, last + overscan) };
}

/**
 * Rows visible inside `[top, top + height)`. Prefers rows whose full tile box fits inside the viewport so Tab
 * re-entry and scroll focus handoff never land on an overscan or clipped row that would scroll the pane backward.
 */
export function projectGridVisibleRange(layout: ProjectGridLayout, top: number, height: number, gap = PROJECT_GRID_GAP): ProjectGridRange {
  if (layout.rows === 0) return { startRow: 0, endRow: 0 };
  const first = Math.min(layout.rows - 1, Math.max(0, rowAfter(layout.offsets, layout.rows, top) - 1));
  const last = Math.max(first + 1, Math.min(layout.rows, rowAfter(layout.offsets, layout.rows, top + height - 1)));
  const bottom = top + height;
  let fullStart = -1;
  let fullEnd = -1;
  let overlapStart = -1;
  let overlapEnd = -1;
  for (let row = first; row < last; row += 1) {
    const rowTop = layout.offsets[row];
    const rowBottom = layout.offsets[row + 1] - gap;
    if (rowBottom > top && rowTop < bottom) {
      if (overlapStart < 0) overlapStart = row;
      overlapEnd = row + 1;
    }
    if (rowTop >= top && rowBottom <= bottom) {
      if (fullStart < 0) fullStart = row;
      fullEnd = row + 1;
    }
  }
  if (fullStart >= 0) return { startRow: fullStart, endRow: fullEnd };
  if (overlapStart >= 0) return { startRow: overlapStart, endRow: overlapEnd };
  return { startRow: first, endRow: first + 1 };
}

/** The photos whose tile a box touches, in the grid's own coordinates, whether or not their rows are mounted. */
export function projectGridIndexesInBox(
  layout: ProjectGridLayout,
  count: number,
  width: number,
  box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
  gap = PROJECT_GRID_GAP,
): number[] {
  const stride = (width + gap) / layout.columns;
  const found: number[] = [];
  for (let row = Math.max(0, rowAfter(layout.offsets, layout.rows, box.top) - 1); row < layout.rows && layout.offsets[row] < box.bottom; row += 1) {
    if (layout.offsets[row + 1] - gap <= box.top) continue;
    for (let column = 0; column < layout.columns; column += 1) {
      const index = row * layout.columns + column;
      if (index < count && column * stride < box.right && (column + 1) * stride - gap > box.left) found.push(index);
    }
  }
  return found;
}
