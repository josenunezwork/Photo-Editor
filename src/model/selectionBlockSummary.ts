import { clamp01 } from '@/lib/mathUtils';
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
const knownFullSelections = new WeakMap<object, Float32Array>();

/** Records a full unfeathered selection so whole-canvas checks skip scanning every pixel. */
export function markKnownFullSelection(selection: Pick<Selection, 'data'>): void {
  knownFullSelections.set(selection, selection.data);
}

/** True only when `selection` was marked full and still holds the exact same backing array. */
export function isKnownFullSelection(
  selection: Pick<Selection, 'width' | 'height' | 'data' | 'bounds'> | null | undefined,
): boolean {
  return selection != null && knownFullSelections.get(selection) === selection.data;
}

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

export function ensureSelectionBlockSummary(selection: Selection): SelectionBlockSummary {
  const existing = summaryCache.get(selection);
  if (existing) {
    return existing;
  }
  const built = buildSelectionBlockSummary(selection.width, selection.height, selection.data, selection.bounds);
  summaryCache.set(selection, built);
  return built;
}

export function attachUniformSelectionBlockSummary(
  selection: Selection,
  blockState: typeof SELECTION_BLOCK_OUTSIDE | typeof SELECTION_BLOCK_INSIDE,
): void {
  const { width, height } = selection;
  const cols = Math.ceil(width / SELECTION_BLOCK_SIZE);
  const rows = Math.ceil(height / SELECTION_BLOCK_SIZE);
  const states = new Uint8Array(cols * rows);
  if (blockState === SELECTION_BLOCK_INSIDE && width > 0 && height > 0) {
    states.fill(SELECTION_BLOCK_INSIDE);
  }
  summaryCache.set(selection, { width, height, cols, rows, states });
}

/**
 * Attaches an 8×8 block summary when `[fullX0..fullX1] × [fullY0..fullY1]` is
 * known to have coverage `>= 0.5`, classifying only the 1-block perimeter.
 */
export function attachInteriorSpanBlockSummary(
  selection: Selection,
  fullX0: number,
  fullX1: number,
  fullY0: number,
  fullY1: number,
): void {
  const { width, height, data, bounds } = selection;
  const cols = Math.ceil(width / SELECTION_BLOCK_SIZE);
  const rows = Math.ceil(height / SELECTION_BLOCK_SIZE);
  const states = new Uint8Array(cols * rows);

  if (!bounds || width <= 0 || height <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    summaryCache.set(selection, { width, height, cols, rows, states });
    return;
  }

  const bx0 = Math.max(0, Math.floor(bounds.x / SELECTION_BLOCK_SIZE));
  const by0 = Math.max(0, Math.floor(bounds.y / SELECTION_BLOCK_SIZE));
  const bx1 = Math.min(cols - 1, Math.floor((bounds.x + bounds.w - 1) / SELECTION_BLOCK_SIZE));
  const by1 = Math.min(rows - 1, Math.floor((bounds.y + bounds.h - 1) / SELECTION_BLOCK_SIZE));

  const innerBx0 = fullX1 >= fullX0 ? Math.ceil(fullX0 / SELECTION_BLOCK_SIZE) : 1;
  const innerBx1 = fullX1 >= fullX0 ? Math.floor((fullX1 + 1) / SELECTION_BLOCK_SIZE) - 1 : 0;
  const innerBy0 = fullY1 >= fullY0 ? Math.ceil(fullY0 / SELECTION_BLOCK_SIZE) : 1;
  const innerBy1 = fullY1 >= fullY0 ? Math.floor((fullY1 + 1) / SELECTION_BLOCK_SIZE) - 1 : 0;

  for (let by = by0; by <= by1; by += 1) {
    const blockRow = by * cols;
    if (by >= innerBy0 && by <= innerBy1 && innerBx1 >= innerBx0) {
      for (let bx = bx0; bx < innerBx0 && bx <= bx1; bx += 1) {
        states[blockRow + bx] = classifySingleBlock(data, width, height, bx, by);
      }
      const fillStart = Math.max(bx0, innerBx0);
      const fillEnd = Math.min(bx1, innerBx1);
      if (fillEnd >= fillStart) {
        states.fill(SELECTION_BLOCK_INSIDE, blockRow + fillStart, blockRow + fillEnd + 1);
      }
      for (let bx = Math.max(bx0, innerBx1 + 1); bx <= bx1; bx += 1) {
        states[blockRow + bx] = classifySingleBlock(data, width, height, bx, by);
      }
    } else {
      for (let bx = bx0; bx <= bx1; bx += 1) {
        states[blockRow + bx] = classifySingleBlock(data, width, height, bx, by);
      }
    }
  }

  summaryCache.set(selection, { width, height, cols, rows, states });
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
  if (xStart >= xEnd || yStart >= yEnd) {
    return SELECTION_BLOCK_OUTSIDE;
  }

  const firstInside = data[yStart * width + xStart]! >= 0.5;
  for (let y = yStart; y < yEnd; y += 1) {
    const row = y * width;
    for (let x = xStart; x < xEnd; x += 1) {
      if ((data[row + x]! >= 0.5) !== firstInside) {
        return SELECTION_BLOCK_MIXED;
      }
    }
  }

  return firstInside ? SELECTION_BLOCK_INSIDE : SELECTION_BLOCK_OUTSIDE;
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

/** Attaches the inverted block summary when exact inversion holds, or builds it lazily from pixels. */
export function attachInvertedSelectionBlockSummary(
  source: Selection,
  inverted: Selection,
  canInvertSummary: boolean,
): void {
  const prev = canInvertSummary ? getSelectionBlockSummary(source) : null;
  if (prev && prev.width === inverted.width && prev.height === inverted.height) {
    const states = new Uint8Array(prev.states.length);
    for (let i = 0; i < states.length; i += 1) {
      states[i] = 2 - prev.states[i]!;
    }
    attachSelectionBlockSummary(inverted, {
      width: inverted.width,
      height: inverted.height,
      cols: prev.cols,
      rows: prev.rows,
      states,
    });
  } else {
    ensureSelectionBlockSummary(inverted);
  }
}

/**
 * Derives and attaches a block summary for a whole-pixel translated selection
 * from `source`'s summary, classifying pixels only on non-uniform perimeter blocks.
 */
export function attachTranslatedSelectionBlockSummary(
  source: Selection,
  translated: Selection,
  dx: number,
  dy: number,
): void {
  const srcSummary = getSelectionBlockSummary(source);
  if (!srcSummary || srcSummary.width !== translated.width || srcSummary.height !== translated.height) {
    return;
  }
  const { width, height, cols, rows, states: srcStates } = srcSummary;
  const states = new Uint8Array(cols * rows);
  const bounds = translated.bounds;
  if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
    attachSelectionBlockSummary(translated, { width, height, cols, rows, states });
    return;
  }
  const bx0 = Math.max(0, Math.floor(bounds.x / SELECTION_BLOCK_SIZE));
  const by0 = Math.max(0, Math.floor(bounds.y / SELECTION_BLOCK_SIZE));
  const bx1 = Math.min(cols - 1, Math.floor((bounds.x + bounds.w - 1) / SELECTION_BLOCK_SIZE));
  const by1 = Math.min(rows - 1, Math.floor((bounds.y + bounds.h - 1) / SELECTION_BLOCK_SIZE));
  for (let by = by0; by <= by1; by += 1) {
    const sy0 = by * SELECTION_BLOCK_SIZE - dy;
    const sy1 = Math.min(height, by * SELECTION_BLOCK_SIZE + SELECTION_BLOCK_SIZE) - 1 - dy;
    const sby0 = Math.floor(sy0 / SELECTION_BLOCK_SIZE);
    const sby1 = Math.floor(sy1 / SELECTION_BLOCK_SIZE);
    const blockRow = by * cols;
    for (let bx = bx0; bx <= bx1; bx += 1) {
      const sx0 = bx * SELECTION_BLOCK_SIZE - dx;
      const sx1 = Math.min(width, bx * SELECTION_BLOCK_SIZE + SELECTION_BLOCK_SIZE) - 1 - dx;
      const sbx0 = Math.floor(sx0 / SELECTION_BLOCK_SIZE);
      const sbx1 = Math.floor(sx1 / SELECTION_BLOCK_SIZE);
      let allInside = sx0 >= 0 && sy0 >= 0 && sx1 < width && sy1 < height;
      let allOutside = true;
      for (let sby = sby0; sby <= sby1; sby += 1) {
        for (let sbx = sbx0; sbx <= sbx1; sbx += 1) {
          const st = sbx >= 0 && sby >= 0 && sbx < cols && sby < rows
            ? srcStates[sby * cols + sbx]!
            : SELECTION_BLOCK_OUTSIDE;
          if (st !== SELECTION_BLOCK_INSIDE) allInside = false;
          if (st !== SELECTION_BLOCK_OUTSIDE) allOutside = false;
        }
      }
      states[blockRow + bx] = allInside
        ? SELECTION_BLOCK_INSIDE
        : allOutside
          ? SELECTION_BLOCK_OUTSIDE
          : classifySingleBlock(translated.data, width, height, bx, by);
    }
  }
  attachSelectionBlockSummary(translated, { width, height, cols, rows, states });
}

/**
 * Inverts `src` into a fresh `Float32Array(total)` using `Float32Array.fill` on
 * 0-spans and skipping 1-spans (already zeroed), matching `clamp01(1 - s)` bit-for-bit.
 */
export function invertSelectionMaskData(
  src: Float32Array,
  total: number,
  sameSize: boolean,
): { result: Float32Array; hadHalf: boolean; allZero: boolean; hadNaN: boolean } {
  const result = new Float32Array(total);
  let hadHalf = !sameSize;
  let allZero = sameSize;
  let hadNaN = false;
  if (sameSize) {
    for (let i = 0; i < total; ) {
      const s = src[i]!;
      if (s === 0) {
        const start = i;
        while (i < total && src[i] === 0) i += 1;
        result.fill(1, start, i);
      } else if (s === 1) {
        allZero = false;
        while (i < total && src[i] === 1) i += 1;
      } else {
        allZero = false;
        if (s === 0.5) hadHalf = true;
        if (Number.isNaN(s)) hadNaN = true;
        result[i] = s < 0 ? 1 : s > 1 ? 0 : 1 - s;
        i += 1;
      }
    }
  } else {
    for (let i = 0; i < total; i += 1) {
      const value = clamp01(1 - (src[i] ?? 0));
      if (Number.isNaN(value)) hadNaN = true;
      result[i] = value;
    }
  }
  return { result, hadHalf, allZero, hadNaN };
}

/** Strict `value > 0` bounds fallback for inverted masks containing NaN values. */
export function positiveBoundsFromMask(
  width: number,
  height: number,
  data: Float32Array,
): SelectionBounds | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (data[row + x]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
    : null;
}
