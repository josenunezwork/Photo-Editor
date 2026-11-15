import type { Selection, SelectionBounds, SelectionCombineMode } from './Selection';

export const SELECTION_BLOCK_SIZE = 8;
export const SELECTION_BLOCK_OUTSIDE = 0;
export const SELECTION_BLOCK_MIXED = 1;
export const SELECTION_BLOCK_INSIDE = 2;

export interface SelectionBlockSummary {
  readonly width: number;
  readonly height: number;
  readonly cols: number;
  readonly rows: number;
  /** Per-8×8-block state against the `>= 0.5` marching-ants contour threshold. */
  readonly states: Uint8Array;
}

export interface ReducedSelectionPreviewGrid {
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly data: Float32Array;
  readonly bounds: SelectionBounds | null;
}

export interface IncrementalSelectionBlockSummaryBuilder {
  readonly selection: Selection;
  readonly width: number;
  readonly height: number;
  readonly cols: number;
  readonly rows: number;
  readonly states: Uint8Array;
  readonly bx0: number;
  readonly bx1: number;
  readonly by1: number;
  nextBy: number;
  done: boolean;
}

const EMPTY_PREVIEW_MASK = new Float32Array(0);
const summaryCache = new WeakMap<Selection, SelectionBlockSummary>();
const builderCache = new WeakMap<Selection, IncrementalSelectionBlockSummaryBuilder>();
const reducedGridCache = new WeakMap<Selection, ReducedSelectionPreviewGrid>();

export function attachSelectionBlockSummary(
  selection: Selection,
  summary: SelectionBlockSummary,
): void {
  if (
    summary.width === selection.width
    && summary.height === selection.height
    && summary.cols === Math.ceil(selection.width / SELECTION_BLOCK_SIZE)
    && summary.rows === Math.ceil(selection.height / SELECTION_BLOCK_SIZE)
    && summary.states.length === summary.cols * summary.rows
  ) {
    summaryCache.set(selection, summary);
  }
}

export function getSelectionBlockSummary(selection: Selection): SelectionBlockSummary | null {
  return summaryCache.get(selection) ?? null;
}

function createReducedPreviewId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `selection-preview-${crypto.randomUUID()}`;
  }
  return `selection-preview-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createReducedPreviewSelection(
  documentWidth: number,
  documentHeight: number,
  grid: ReducedSelectionPreviewGrid,
  feather = 0,
): Selection {
  let scaledBounds: SelectionBounds | null = null;
  if (grid.bounds && grid.gridWidth > 0 && grid.gridHeight > 0 && documentWidth > 0 && documentHeight > 0) {
    const scaleX = documentWidth / grid.gridWidth;
    const scaleY = documentHeight / grid.gridHeight;
    const x0 = Math.max(0, Math.min(documentWidth, Math.floor(grid.bounds.x * scaleX)));
    const y0 = Math.max(0, Math.min(documentHeight, Math.floor(grid.bounds.y * scaleY)));
    const x1 = Math.max(x0, Math.min(documentWidth, Math.ceil((grid.bounds.x + grid.bounds.w) * scaleX)));
    const y1 = Math.max(y0, Math.min(documentHeight, Math.ceil((grid.bounds.y + grid.bounds.h) * scaleY)));
    if (x1 > x0 && y1 > y0) {
      scaledBounds = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
  }

  const selection: Selection = {
    id: createReducedPreviewId(),
    width: documentWidth,
    height: documentHeight,
    data: EMPTY_PREVIEW_MASK,
    feather,
    bounds: scaledBounds,
  };
  reducedGridCache.set(selection, grid);
  return selection;
}

export function getReducedSelectionPreviewGrid(selection: Selection): ReducedSelectionPreviewGrid | null {
  return reducedGridCache.get(selection) ?? null;
}

function classifySingleBlock(
  data: Float32Array,
  width: number,
  height: number,
  bx: number,
  by: number,
): number {
  const xStart = bx * SELECTION_BLOCK_SIZE;
  const yStart = by * SELECTION_BLOCK_SIZE;
  const xEnd = Math.min(width, xStart + SELECTION_BLOCK_SIZE);
  const yEnd = Math.min(height, yStart + SELECTION_BLOCK_SIZE);
  let hasInside = false;
  let hasOutside = false;

  for (let y = yStart; y < yEnd; y += 1) {
    const row = y * width;

    for (let x = xStart; x < xEnd; x += 1) {
      if ((data[row + x] ?? 0) >= 0.5) {
        hasInside = true;
      } else {
        hasOutside = true;
      }
    }

    if (hasInside && hasOutside) {
      return SELECTION_BLOCK_MIXED;
    }
  }

  if (!hasInside) {
    return SELECTION_BLOCK_OUTSIDE;
  }

  return hasOutside ? SELECTION_BLOCK_MIXED : SELECTION_BLOCK_INSIDE;
}

/**
 * Computes the 8×8 occupancy classification for the `>= 0.5` marching-ants
 * contour over `bounds` only; blocks outside `bounds` remain `0` (outside).
 */
export function buildSelectionBlockSummary(
  width: number,
  height: number,
  data: Float32Array,
  bounds: SelectionBounds | null,
): SelectionBlockSummary {
  const cols = Math.ceil(width / SELECTION_BLOCK_SIZE);
  const rows = Math.ceil(height / SELECTION_BLOCK_SIZE);
  const states = new Uint8Array(cols * rows);

  if (!bounds || width <= 0 || height <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    return { width, height, cols, rows, states };
  }

  const bx0 = Math.max(0, Math.floor(bounds.x / SELECTION_BLOCK_SIZE));
  const by0 = Math.max(0, Math.floor(bounds.y / SELECTION_BLOCK_SIZE));
  const bx1 = Math.min(cols - 1, Math.floor((bounds.x + bounds.w - 1) / SELECTION_BLOCK_SIZE));
  const by1 = Math.min(rows - 1, Math.floor((bounds.y + bounds.h - 1) / SELECTION_BLOCK_SIZE));

  for (let by = by0; by <= by1; by += 1) {
    const blockRow = by * cols;
    for (let bx = bx0; bx <= bx1; bx += 1) {
      states[blockRow + bx] = classifySingleBlock(data, width, height, bx, by);
    }
  }

  return { width, height, cols, rows, states };
}

export function createIncrementalSelectionBlockSummaryBuilder(
  selection: Selection,
): IncrementalSelectionBlockSummaryBuilder {
  const width = selection.width;
  const height = selection.height;
  const cols = Math.ceil(width / SELECTION_BLOCK_SIZE);
  const rows = Math.ceil(height / SELECTION_BLOCK_SIZE);
  const states = new Uint8Array(cols * rows);
  const bounds = selection.bounds;

  if (!bounds || width <= 0 || height <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    const summary: SelectionBlockSummary = { width, height, cols, rows, states };
    attachSelectionBlockSummary(selection, summary);
    return {
      selection,
      width,
      height,
      cols,
      rows,
      states,
      bx0: 0,
      bx1: -1,
      by1: -1,
      nextBy: 0,
      done: true,
    };
  }

  const bx0 = Math.max(0, Math.floor(bounds.x / SELECTION_BLOCK_SIZE));
  const by0 = Math.max(0, Math.floor(bounds.y / SELECTION_BLOCK_SIZE));
  const bx1 = Math.min(cols - 1, Math.floor((bounds.x + bounds.w - 1) / SELECTION_BLOCK_SIZE));
  const by1 = Math.min(rows - 1, Math.floor((bounds.y + bounds.h - 1) / SELECTION_BLOCK_SIZE));

  return {
    selection,
    width,
    height,
    cols,
    rows,
    states,
    bx0,
    bx1,
    by1,
    nextBy: by0,
    done: by0 > by1 || bx0 > bx1,
  };
}

export function advanceSelectionBlockSummaryBuilder(
  builder: IncrementalSelectionBlockSummaryBuilder,
  budgetMs: number,
  now: () => number = () => performance.now(),
): SelectionBlockSummary | null {
  if (builder.done) {
    const existing = getSelectionBlockSummary(builder.selection);
    if (existing) {
      return existing;
    }
    const summary: SelectionBlockSummary = {
      width: builder.width,
      height: builder.height,
      cols: builder.cols,
      rows: builder.rows,
      states: builder.states,
    };
    attachSelectionBlockSummary(builder.selection, summary);
    return summary;
  }

  const deadline = now() + Math.max(0.5, budgetMs);
  const data = builder.selection.data;

  while (builder.nextBy <= builder.by1) {
    const by = builder.nextBy;
    const blockRow = by * builder.cols;
    for (let bx = builder.bx0; bx <= builder.bx1; bx += 1) {
      builder.states[blockRow + bx] = classifySingleBlock(data, builder.width, builder.height, bx, by);
    }
    builder.nextBy += 1;

    if ((by & 7) === 7 && now() >= deadline && builder.nextBy <= builder.by1) {
      return null;
    }
  }

  builder.done = true;
  const summary: SelectionBlockSummary = {
    width: builder.width,
    height: builder.height,
    cols: builder.cols,
    rows: builder.rows,
    states: builder.states,
  };
  attachSelectionBlockSummary(builder.selection, summary);
  builderCache.delete(builder.selection);
  return summary;
}

export function getOrCreateSelectionBlockSummaryBuilder(
  selection: Selection,
): IncrementalSelectionBlockSummaryBuilder {
  const existing = builderCache.get(selection);
  if (existing) {
    return existing;
  }
  const created = createIncrementalSelectionBlockSummaryBuilder(selection);
  if (!created.done) {
    builderCache.set(selection, created);
  }
  return created;
}

function blockDisjointFromBounds(bx: number, by: number, bounds: SelectionBounds | null): boolean {
  if (!bounds) {
    return true;
  }
  const x0 = bx * SELECTION_BLOCK_SIZE;
  const y0 = by * SELECTION_BLOCK_SIZE;
  const x1 = x0 + SELECTION_BLOCK_SIZE;
  const y1 = y0 + SELECTION_BLOCK_SIZE;
  return x1 <= bounds.x
    || y1 <= bounds.y
    || x0 >= bounds.x + bounds.w
    || y0 >= bounds.y + bounds.h;
}

/**
 * Derives and attaches a `SelectionBlockSummary` for `combined` after boolean
 * selection combination, reusing `current` and `addOn` block summaries to skip
 * homogeneous interior/exterior blocks whenever available.
 */
export function attachCombinedSelectionBlockSummary(
  current: Selection | null,
  addOn: Selection,
  combined: Selection | null,
  mode: SelectionCombineMode,
): void {
  if (!combined || getSelectionBlockSummary(combined)) {
    return;
  }

  const currentSummary = current ? getSelectionBlockSummary(current) : null;
  const addOnSummary = getSelectionBlockSummary(addOn);
  if (
    !current
    || mode === 'replace'
    || !currentSummary
    || !addOnSummary
    || currentSummary.cols !== addOnSummary.cols
    || currentSummary.rows !== addOnSummary.rows
    || current.width !== combined.width
    || current.height !== combined.height
  ) {
    attachSelectionBlockSummary(
      combined,
      buildSelectionBlockSummary(combined.width, combined.height, combined.data, combined.bounds),
    );
    return;
  }

  const width = combined.width;
  const height = combined.height;
  const cols = currentSummary.cols;
  const rows = currentSummary.rows;
  const states = new Uint8Array(cols * rows);
  const bounds = combined.bounds;

  if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
    attachSelectionBlockSummary(combined, { width, height, cols, rows, states });
    return;
  }

  const bx0 = Math.max(0, Math.floor(bounds.x / SELECTION_BLOCK_SIZE));
  const by0 = Math.max(0, Math.floor(bounds.y / SELECTION_BLOCK_SIZE));
  const bx1 = Math.min(cols - 1, Math.floor((bounds.x + bounds.w - 1) / SELECTION_BLOCK_SIZE));
  const by1 = Math.min(rows - 1, Math.floor((bounds.y + bounds.h - 1) / SELECTION_BLOCK_SIZE));
  const prevStates = currentSummary.states;
  const nextStates = addOnSummary.states;

  for (let by = by0; by <= by1; by += 1) {
    const blockRow = by * cols;
    for (let bx = bx0; bx <= bx1; bx += 1) {
      const idx = blockRow + bx;
      const prev = prevStates[idx] ?? SELECTION_BLOCK_OUTSIDE;
      const next = nextStates[idx] ?? SELECTION_BLOCK_OUTSIDE;

      if (mode === 'add') {
        if (prev === SELECTION_BLOCK_INSIDE || next === SELECTION_BLOCK_INSIDE) {
          states[idx] = SELECTION_BLOCK_INSIDE;
          continue;
        }
        if (blockDisjointFromBounds(bx, by, current.bounds)) {
          states[idx] = next;
          continue;
        }
        if (blockDisjointFromBounds(bx, by, addOn.bounds)) {
          states[idx] = prev;
          continue;
        }
      } else if (mode === 'subtract') {
        if (prev === SELECTION_BLOCK_OUTSIDE) {
          states[idx] = SELECTION_BLOCK_OUTSIDE;
          continue;
        }
        if (blockDisjointFromBounds(bx, by, addOn.bounds)) {
          states[idx] = prev;
          continue;
        }
      } else {
        if (prev === SELECTION_BLOCK_OUTSIDE || next === SELECTION_BLOCK_OUTSIDE) {
          states[idx] = SELECTION_BLOCK_OUTSIDE;
          continue;
        }
        if (prev === SELECTION_BLOCK_INSIDE && next === SELECTION_BLOCK_INSIDE) {
          states[idx] = SELECTION_BLOCK_INSIDE;
          continue;
        }
      }

      states[idx] = classifySingleBlock(combined.data, width, height, bx, by);
    }
  }

  attachSelectionBlockSummary(combined, { width, height, cols, rows, states });
}
