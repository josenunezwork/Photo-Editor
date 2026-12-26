import { bufferMaxCapacityBytes } from '@/lib/retainedBufferBytes';
import type { Document } from '@/model/Document';
import { clamp01 } from '@/lib/mathUtils';
import {
  attachCombinedSelectionBlockSummary,
  attachInteriorSpanBlockSummary,
  attachSelectionBlockSummary,
  attachUniformSelectionBlockSummary,
  ensureSelectionBlockSummary,
  getSelectionBlockSummary,
  SELECTION_BLOCK_INSIDE,
  SELECTION_BLOCK_OUTSIDE,
} from './selectionBlockSummary';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and Construction      — Mask, bounds and shape types; ids, clones, value lookup, and full/empty/mask constructors.
//   2. Bounds and Boolean Combines — Bounds scans and window clamps feed the replace/add/subtract/intersect combines and invert.
//   3. Shape Rasterization         — Rectangle, ellipse and polygon rasterizers, antialiased by supersampling.
//   4. Feather and Morphology      — Gaussian feather, grow/shrink/border via van Herk morphology, chunked convolution.
//   5. Retained Buffer Accounting  — Retained-byte figures history uses to budget selection masks.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Types and Construction ────────────────────────────────────────────────

export { clamp01 };

export type SelectionCombineMode = 'replace' | 'add' | 'subtract' | 'intersect';

export interface SelectionBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Selection {
  id: string;
  width: number;
  height: number;
  data: Float32Array;
  bounds: SelectionBounds | null;
  feather: number;
}

/** An owned backing allocation retained by a history command. */
export interface SelectionRetainedBuffer {
  readonly buffer: ArrayBufferLike;
  readonly byteLength: number;
}

export interface RasterShapeOptions {
  width: number;
  height: number;
  antialias?: boolean;
}

export interface RectShape {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PointShape {
  x: number;
  y: number;
}

const AA_SAMPLES: readonly PointShape[] = [
  { x: 0.25, y: 0.25 },
  { x: 0.75, y: 0.25 },
  { x: 0.25, y: 0.75 },
  { x: 0.75, y: 0.75 },
];

const CENTER_SAMPLE: readonly PointShape[] = [{ x: 0.5, y: 0.5 }];

function createSelectionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `selection-${crypto.randomUUID()}`;
  }

  return `selection-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function cloneSelection(selection: Selection): Selection {
  const cloned: Selection = {
    ...selection,
    id: createSelectionId(),
    data: new Float32Array(selection.data),
  };
  const summary = getSelectionBlockSummary(selection);
  if (summary) {
    attachSelectionBlockSummary(cloned, summary);
  }
  return cloned;
}

export function selectionValueAt(selection: Selection | null, x: number, y: number): number {
  if (!selection) {
    return 1;
  }

  const ix = Math.floor(x);
  const iy = Math.floor(y);

  if (ix < 0 || iy < 0 || ix >= selection.width || iy >= selection.height) {
    return 0;
  }

  return selection.data[iy * selection.width + ix] ?? 0;
}


export function createSelectionFromMask(
  width: number,
  height: number,
  data: Float32Array,
  feather = 0,
): Selection {
  if (data.length !== width * height) {
    throw new Error('Selection mask size does not match its dimensions.');
  }

  const clamped = new Float32Array(data.length);

  for (let index = 0; index < data.length; index += 1) {
    clamped[index] = clamp01(data[index]!);
  }

  return createSelectionFromNormalizedMask(width, height, clamped, feather);
}

/**
 * Creates a selection from caller-owned coverage that is already normalized to
 * the inclusive 0..1 range. This avoids a second full-mask copy while loading
 * trusted decoded data; callers must not mutate `data` after handing it off.
 */
export function createSelectionFromNormalizedMask(
  width: number,
  height: number,
  data: Float32Array,
  feather = 0,
  knownBounds?: SelectionBounds | null,
): Selection {
  if (data.length !== width * height) {
    throw new Error('Selection mask size does not match its dimensions.');
  }

  return {
    id: createSelectionId(),
    width,
    height,
    data,
    bounds: knownBounds === undefined ? boundsFromMask(width, height, data) : knownBounds,
    feather,
  };
}

export function createFullSelection(width: number, height: number): Selection {
  const data = new Float32Array(width * height);
  data.fill(1);
  const bounds = width > 0 && height > 0 ? { x: 0, y: 0, w: width, h: height } : null;
  const selection = createSelectionFromNormalizedMask(width, height, data, 0, bounds);
  attachUniformSelectionBlockSummary(selection, SELECTION_BLOCK_INSIDE);
  return selection;
}

export function createEmptySelection(width: number, height: number): Selection {
  return emptySelectionOver(width, height, new Float32Array(width * height));
}

/** Wraps an all-zero `data` the caller already allocated, so an empty combine result costs no second mask. */
function emptySelectionOver(width: number, height: number, data: Float32Array): Selection {
  const selection = createSelectionFromNormalizedMask(width, height, data, 0, null);
  attachUniformSelectionBlockSummary(selection, SELECTION_BLOCK_OUTSIDE);
  return selection;
}

// ── 2. Bounds and Boolean Combines ───────────────────────────────────────────

/** Recomputes tight non-zero selection bounds strictly inside `[xStart, xEndExclusive) × [yStart, yEndExclusive)`. */
export function selectionBoundsInWindow(
  width: number,
  data: Float32Array,
  xStart: number,
  xEndExclusive: number,
  yStart: number,
  yEndExclusive: number,
): SelectionBounds | null {
  const height = width > 0 ? Math.floor(data.length / width) : 0;
  return boundsInWindow(
    width,
    data,
    Math.max(0, xStart),
    Math.min(width, xEndExclusive),
    Math.max(0, yStart),
    Math.min(height, yEndExclusive),
  );
}

function boundsInWindow(
  width: number,
  data: Float32Array,
  xStart: number,
  xEndExclusive: number,
  yStart: number,
  yEndExclusive: number,
): SelectionBounds | null {
  if (xEndExclusive <= xStart || yEndExclusive <= yStart) {
    return null;
  }

  let minX = xEndExclusive;
  let minY = yEndExclusive;
  let maxX = -1;
  let maxY = -1;

  for (let y = yStart; y < yEndExclusive; y += 1) {
    const row = y * width;
    let firstX = -1;

    for (let x = xStart; x < xEndExclusive; x += 1) {
      if (!(data[row + x]! <= 0)) {
        firstX = x;
        break;
      }
    }

    if (firstX < 0) {
      continue;
    }

    let lastX = firstX;
    for (let x = xEndExclusive - 1; x > firstX; x -= 1) {
      if (!(data[row + x]! <= 0)) {
        lastX = x;
        break;
      }
    }

    if (firstX < minX) minX = firstX;
    if (lastX > maxX) maxX = lastX;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
  };
}

export function boundsFromMask(width: number, height: number, data: Float32Array): SelectionBounds | null {
  return boundsInWindow(width, data, 0, width, 0, height);
}

function unionSelectionBounds(
  a: SelectionBounds | null,
  b: SelectionBounds | null,
  width: number,
  height: number,
): SelectionBounds | null {
  if (!a && !b) {
    return null;
  }

  if (!a) {
    return clampBoundsToCanvas(b!, width, height);
  }

  if (!b) {
    return clampBoundsToCanvas(a, width, height);
  }

  const x0 = Math.max(0, Math.min(a.x, b.x));
  const y0 = Math.max(0, Math.min(a.y, b.y));
  const x1 = Math.min(width, Math.max(a.x + a.w, b.x + b.w));
  const y1 = Math.min(height, Math.max(a.y + a.h, b.y + b.h));

  if (x1 <= x0 || y1 <= y0) {
    return null;
  }

  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function intersectSelectionBounds(
  a: SelectionBounds | null,
  b: SelectionBounds | null,
  width: number,
  height: number,
): SelectionBounds | null {
  if (!a || !b) {
    return null;
  }

  const x0 = Math.max(0, a.x, b.x);
  const y0 = Math.max(0, a.y, b.y);
  const x1 = Math.min(width, a.x + a.w, b.x + b.w);
  const y1 = Math.min(height, a.y + a.h, b.y + b.h);

  if (x1 <= x0 || y1 <= y0) {
    return null;
  }

  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function clampBoundsToCanvas(
  bounds: SelectionBounds,
  width: number,
  height: number,
): SelectionBounds | null {
  const x0 = Math.max(0, bounds.x);
  const y0 = Math.max(0, bounds.y);
  const x1 = Math.min(width, bounds.x + bounds.w);
  const y1 = Math.min(height, bounds.y + bounds.h);

  if (x1 <= x0 || y1 <= y0) {
    return null;
  }

  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function copyBoundsRows(
  source: Float32Array,
  dest: Float32Array,
  width: number,
  bounds: SelectionBounds,
): void {
  const x0 = bounds.x;
  const x1 = bounds.x + bounds.w;
  for (let y = bounds.y; y < bounds.y + bounds.h; y += 1) {
    const row = y * width;
    dest.set(source.subarray(row + x0, row + x1), row + x0);
  }
}

function combineSelectionMasks(
  current: Selection,
  addOn: Selection,
  mode: Exclude<SelectionCombineMode, 'replace'>,
  width: number,
  height: number,
): Selection {
  const result = new Float32Array(width * height);

  if (
    current.width !== width ||
    current.height !== height ||
    addOn.width !== width ||
    addOn.height !== height
  ) {
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y += 1) {
      const row = y * width;

      for (let x = 0; x < width; x += 1) {
        const index = row + x;
        const m = current.data[index] ?? 0;
        const a = addOn.data[index] ?? 0;
        const raw = mode === 'add' ? m + a : mode === 'subtract' ? m - a : Math.min(m, a);
        const clamped = clamp01(raw);
        result[index] = clamped;

        if (clamped > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    const bounds = maxX < minX || maxY < minY
      ? null
      : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
    const out = createSelectionFromNormalizedMask(width, height, result, 0, bounds);
    ensureSelectionBlockSummary(out);
    return out;
  }

  const currentWindow = current.bounds ? clampBoundsToCanvas(current.bounds, width, height) : null;
  const addOnWindow = addOn.bounds ? clampBoundsToCanvas(addOn.bounds, width, height) : null;

  if (mode === 'add') {
    const unionWindow = unionSelectionBounds(currentWindow, addOnWindow, width, height);
    if (!unionWindow) {
      return emptySelectionOver(width, height, result);
    }
    if (currentWindow) {
      copyBoundsRows(current.data, result, width, currentWindow);
    }
    if (addOnWindow) {
      const axEnd = addOnWindow.x + addOnWindow.w;
      const ayEnd = addOnWindow.y + addOnWindow.h;
      const addData = addOn.data;
      for (let y = addOnWindow.y; y < ayEnd; y += 1) {
        const row = y * width;
        for (let x = addOnWindow.x; x < axEnd; x += 1) {
          const index = row + x;
          const clamped = clamp01(result[index]! + addData[index]!);
          if (clamped > 0 || Number.isNaN(clamped)) {
            result[index] = clamped;
          }
        }
      }
    }
    const bounds = boundsInWindow(
      width,
      result,
      unionWindow.x,
      unionWindow.x + unionWindow.w,
      unionWindow.y,
      unionWindow.y + unionWindow.h,
    );
    const out = createSelectionFromNormalizedMask(width, height, result, 0, bounds);
    attachCombinedSelectionBlockSummary(current, addOn, out, mode);
    return out;
  }

  if (mode === 'subtract') {
    if (!currentWindow) {
      return emptySelectionOver(width, height, result);
    }
    copyBoundsRows(current.data, result, width, currentWindow);
    const overlap = intersectSelectionBounds(currentWindow, addOnWindow, width, height);
    if (overlap) {
      const oxEnd = overlap.x + overlap.w;
      const oyEnd = overlap.y + overlap.h;
      const addData = addOn.data;
      for (let y = overlap.y; y < oyEnd; y += 1) {
        const row = y * width;
        for (let x = overlap.x; x < oxEnd; x += 1) {
          const index = row + x;
          result[index] = clamp01(result[index]! - addData[index]!);
        }
      }
    }
    const bounds = boundsInWindow(
      width,
      result,
      currentWindow.x,
      currentWindow.x + currentWindow.w,
      currentWindow.y,
      currentWindow.y + currentWindow.h,
    );
    const out = createSelectionFromNormalizedMask(width, height, result, 0, bounds);
    attachCombinedSelectionBlockSummary(current, addOn, out, mode);
    return out;
  }

  const activeWindow = intersectSelectionBounds(currentWindow, addOnWindow, width, height);
  if (!activeWindow) {
    return emptySelectionOver(width, height, result);
  }

  const xEnd = activeWindow.x + activeWindow.w;
  const yEnd = activeWindow.y + activeWindow.h;
  const curData = current.data;
  const addData = addOn.data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = activeWindow.y; y < yEnd; y += 1) {
    const row = y * width;

    for (let x = activeWindow.x; x < xEnd; x += 1) {
      const index = row + x;
      const clamped = clamp01(Math.min(curData[index]!, addData[index]!));

      if (clamped > 0 || Number.isNaN(clamped)) {
        result[index] = clamped;

        if (clamped > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  const bounds = maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  const out = createSelectionFromNormalizedMask(width, height, result, 0, bounds);
  attachCombinedSelectionBlockSummary(current, addOn, out, mode);
  return out;
}

export function combineSelections(
  current: Selection | null,
  addOn: Selection,
  mode: SelectionCombineMode,
  width: number,
  height: number,
): Selection | null {
  if (mode === 'replace') {
    return cloneSelection(addOn);
  }

  if (!current) {
    if (mode === 'subtract') {
      return createEmptySelection(width, height);
    }

    return cloneSelection(addOn);
  }

  return combineSelectionMasks(current, addOn, mode, width, height);
}

/**
 * Combines a freshly allocated `addOn` selection that the caller will not
 * mutate or retain elsewhere, avoiding a duplicate full-mask copy on replace.
 */
export function combineSelectionsOwned(
  current: Selection | null,
  addOn: Selection,
  mode: SelectionCombineMode,
  width: number,
  height: number,
): Selection | null {
  if (mode === 'replace') {
    return addOn;
  }

  if (!current) {
    if (mode === 'subtract') {
      return createEmptySelection(width, height);
    }

    return addOn;
  }

  return combineSelectionMasks(current, addOn, mode, width, height);
}

export function invertSelection(selection: Selection | null, width: number, height: number): Selection {
  if (!selection) {
    return createEmptySelection(width, height);
  }

  const total = width * height;
  const result = new Float32Array(total);
  const src = selection.data;
  const sameSize = src.length === total;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  let hadHalf = !sameSize;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const s = sameSize ? src[row + x]! : (src[row + x] ?? 0);
      if (s === 0.5) hadHalf = true;
      const value = sameSize ? (s <= 0 ? 1 : s >= 1 ? 0 : 1 - s) : clamp01(1 - s);
      result[row + x] = value;
      if (value > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const bounds = maxX >= minX && maxY >= minY ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null;
  const inverted = createSelectionFromNormalizedMask(width, height, result, selection.feather, bounds);
  const prev = sameSize && !hadHalf ? getSelectionBlockSummary(selection) : null;
  if (prev && prev.width === width && prev.height === height) {
    const states = new Uint8Array(prev.states.length);
    for (let i = 0; i < states.length; i += 1) states[i] = 2 - prev.states[i]!;
    attachSelectionBlockSummary(inverted, { width, height, cols: prev.cols, rows: prev.rows, states });
  } else {
    ensureSelectionBlockSummary(inverted);
  }
  return inverted;
}

// ── 3. Shape Rasterization ───────────────────────────────────────────────────

export function rasterizeRectangle(
  rect: RectShape,
  { width, height, antialias = true }: RasterShapeOptions,
): Selection {
  const data = new Float32Array(width * height);
  const x0 = Math.min(rect.x, rect.x + rect.w);
  const y0 = Math.min(rect.y, rect.y + rect.h);
  const x1 = Math.max(rect.x, rect.x + rect.w);
  const y1 = Math.max(rect.y, rect.y + rect.h);

  if (width <= 0 || height <= 0 || !(x1 > x0 && y1 > y0)) {
    const empty = createSelectionFromNormalizedMask(width, height, data, 0, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const axisOffsets = antialias ? [0.25, 0.75] : [0.5];
  const axisCount = axisOffsets.length;
  const minOffset = axisOffsets[0]!;
  const maxOffset = axisOffsets[axisCount - 1]!;
  const invTotal = 1 / (axisCount * axisCount);

  const ry0 = Math.max(0, Math.floor(y0 - maxOffset));
  const ry1 = Math.min(height - 1, Math.ceil(y1 - minOffset));
  const rx0 = Math.max(0, Math.floor(x0 - maxOffset));
  const rx1 = Math.min(width - 1, Math.ceil(x1 - minOffset));

  if (ry1 < ry0 || rx1 < rx0) {
    const empty = createSelectionFromNormalizedMask(width, height, data, 0, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const fullX0 = Math.max(rx0, Math.ceil(x0 - minOffset));
  const fullX1 = Math.min(rx1, Math.ceil(x1 - maxOffset) - 1);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let contourFullY0 = height;
  let contourFullY1 = -1;

  for (let y = ry0; y <= ry1; y += 1) {
    let yHits = 0;
    for (let i = 0; i < axisCount; i += 1) {
      const sy = y + axisOffsets[i]!;
      if (sy >= y0 && sy < y1) {
        yHits += 1;
      }
    }
    if (yHits === 0) {
      continue;
    }

    const row = y * width;
    let rowFirstX = -1;
    let rowLastX = -1;
    const midValue = (yHits * axisCount) * invTotal;

    const leftEnd = fullX1 >= fullX0 ? fullX0 - 1 : rx1;
    for (let x = rx0; x <= leftEnd; x += 1) {
      let xHits = 0;
      for (let i = 0; i < axisCount; i += 1) {
        const sx = x + axisOffsets[i]!;
        if (sx >= x0 && sx < x1) {
          xHits += 1;
        }
      }
      if (xHits > 0) {
        data[row + x] = (xHits * yHits) * invTotal;
        if (rowFirstX < 0) rowFirstX = x;
        rowLastX = x;
      }
    }

    if (fullX1 >= fullX0) {
      data.fill(midValue, row + fullX0, row + fullX1 + 1);
      if (rowFirstX < 0) rowFirstX = fullX0;
      rowLastX = fullX1;
      if (midValue >= 0.5) {
        if (y < contourFullY0) contourFullY0 = y;
        if (y > contourFullY1) contourFullY1 = y;
      }

      for (let x = fullX1 + 1; x <= rx1; x += 1) {
        let xHits = 0;
        for (let i = 0; i < axisCount; i += 1) {
          const sx = x + axisOffsets[i]!;
          if (sx >= x0 && sx < x1) {
            xHits += 1;
          }
        }
        if (xHits > 0) {
          data[row + x] = (xHits * yHits) * invTotal;
          rowLastX = x;
        }
      }
    }

    if (rowFirstX >= 0) {
      if (rowFirstX < minX) minX = rowFirstX;
      if (rowLastX > maxX) maxX = rowLastX;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const bounds = maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  const selection = createSelectionFromNormalizedMask(width, height, data, 0, bounds);
  attachInteriorSpanBlockSummary(selection, fullX0, fullX1, contourFullY0, contourFullY1);
  return selection;
}

export function rasterizeEllipse(
  rect: RectShape,
  { width, height, antialias = true }: RasterShapeOptions,
): Selection {
  const data = new Float32Array(width * height);
  const x0 = Math.min(rect.x, rect.x + rect.w);
  const y0 = Math.min(rect.y, rect.y + rect.h);
  const x1 = Math.max(rect.x, rect.x + rect.w);
  const y1 = Math.max(rect.y, rect.y + rect.h);
  const rx = Math.max(0.0001, (x1 - x0) * 0.5);
  const ry = Math.max(0.0001, (y1 - y0) * 0.5);
  const cx = x0 + rx;
  const cy = y0 + ry;

  if (width <= 0 || height <= 0 || Number.isNaN(cx) || Number.isNaN(cy)) {
    const empty = createSelectionFromNormalizedMask(width, height, data, 0, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const samples = antialias ? AA_SAMPLES : CENTER_SAMPLE;
  const sampleLen = samples.length;
  const invSampleLen = 1 / sampleLen;
  const invRx = 1 / rx;
  const invRy = 1 / ry;
  const ry0 = Math.max(0, Math.floor(cy - ry - 1));
  const ry1 = Math.min(height - 1, Math.ceil(cy + ry + 1));
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = ry0; y <= ry1; y += 1) {
    let minDy2 = Number.POSITIVE_INFINITY;
    let maxDy2 = 0;
    for (let s = 0; s < sampleLen; s += 1) {
      const dy = (y + samples[s]!.y - cy) * invRy;
      const dy2 = dy * dy;
      if (dy2 < minDy2) minDy2 = dy2;
      if (dy2 > maxDy2) maxDy2 = dy2;
    }
    if (minDy2 > 1) {
      continue;
    }

    const outerHalf = rx * Math.sqrt(Math.max(0, 1 - minDy2));
    const rowX0 = Math.max(0, Math.floor(cx - outerHalf - 1));
    const rowX1 = Math.min(width - 1, Math.ceil(cx + outerHalf + 1));
    if (rowX1 < rowX0) {
      continue;
    }

    const row = y * width;
    let rowFirstX = -1;
    let rowLastX = -1;

    let innerX0 = 1;
    let innerX1 = 0;
    if (maxDy2 < 1 - 1e-6) {
      const innerHalf = rx * Math.sqrt(Math.max(0, 1 - maxDy2 - 1e-6));
      innerX0 = Math.max(rowX0, Math.ceil(cx - innerHalf - 0.25) + 1);
      innerX1 = Math.min(rowX1, Math.floor(cx + innerHalf - 0.75) - 1);
    }

    const evalPixel = (x: number): void => {
      let inside = 0;
      for (let s = 0; s < sampleLen; s += 1) {
        const sample = samples[s]!;
        const dx = (x + sample.x - cx) * invRx;
        const dy = (y + sample.y - cy) * invRy;
        if (dx * dx + dy * dy <= 1) {
          inside += 1;
        }
      }
      if (inside > 0) {
        data[row + x] = inside * invSampleLen;
        if (rowFirstX < 0) rowFirstX = x;
        rowLastX = x;
      }
    };

    if (innerX1 >= innerX0) {
      for (let x = rowX0; x < innerX0; x += 1) {
        evalPixel(x);
      }
      data.fill(1, row + innerX0, row + innerX1 + 1);
      if (rowFirstX < 0) rowFirstX = innerX0;
      rowLastX = innerX1;
      for (let x = innerX1 + 1; x <= rowX1; x += 1) {
        evalPixel(x);
      }
    } else {
      for (let x = rowX0; x <= rowX1; x += 1) {
        evalPixel(x);
      }
    }

    if (rowFirstX >= 0) {
      if (rowFirstX < minX) minX = rowFirstX;
      if (rowLastX > maxX) maxX = rowLastX;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const bounds = maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  // Inscribe an axis-aligned inner rectangle (cos 45° = √0.5) so interior 8×8 blocks skip pixel scans.
  const inscribedHalfX = rx * 0.707;
  const inscribedHalfY = ry * 0.707;
  const spanX0 = Math.max(0, Math.ceil(cx - inscribedHalfX) + 1);
  const spanX1 = Math.min(width - 1, Math.floor(cx + inscribedHalfX) - 2);
  const spanY0 = Math.max(0, Math.ceil(cy - inscribedHalfY) + 1);
  const spanY1 = Math.min(height - 1, Math.floor(cy + inscribedHalfY) - 2);
  const selection = createSelectionFromNormalizedMask(width, height, data, 0, bounds);
  attachInteriorSpanBlockSummary(selection, spanX0, spanX1, spanY0, spanY1);
  return selection;
}

/**
 * Even-odd polygon fill over the same sample grid a per-pixel point-in-polygon
 * test would use, but scanline-ordered: for each sample row the edge crossings
 * are computed once and turned into spans, instead of re-walking every edge for
 * every pixel. That is O(H·N + W·H) rather than O(W·H·N) — the difference
 * between 21 s and a few tens of ms for a 4000x3000 document with a 100-vertex
 * boundary, which is what a magnetic-lasso trace produces (GIMP_ALGORITHMS.md
 * §5.9.5). Results are identical: the crossing expression, the strict `x <
 * crossing` parity rule, and the sample offsets are unchanged.
 */
export function rasterizePolygon(
  points: readonly PointShape[],
  { width, height, antialias = true }: RasterShapeOptions,
): Selection {
  const data = new Float32Array(width * height);

  if (points.length < 3 || width <= 0 || height <= 0) {
    const empty = createSelectionFromNormalizedMask(width, height, data, 0, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  let polyMinY = Number.POSITIVE_INFINITY;
  let polyMaxY = Number.NEGATIVE_INFINITY;
  let allFinite = true;
  for (let i = 0; i < points.length; i += 1) {
    const py = points[i]?.y ?? Number.NaN;
    if (!Number.isFinite(py)) {
      allFinite = false;
      break;
    }
    if (py < polyMinY) polyMinY = py;
    if (py > polyMaxY) polyMaxY = py;
  }

  const ry0 = allFinite ? Math.max(0, Math.floor(polyMinY) - 1) : 0;
  const ry1 = allFinite ? Math.min(height - 1, Math.ceil(polyMaxY) + 1) : height - 1;
  if (ry1 < ry0) {
    const empty = createSelectionFromNormalizedMask(width, height, data, 0, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const samples = antialias ? AA_SAMPLES : CENTER_SAMPLE;
  const sampleLen = samples.length;
  const invSampleLen = 1 / sampleLen;
  const sampleRows = new Map<number, number[]>();

  for (const sample of samples) {
    const columns = sampleRows.get(sample.y);

    if (columns) {
      columns.push(sample.x);
    } else {
      sampleRows.set(sample.y, [sample.x]);
    }
  }

  const crossings = new Float64Array(points.length);
  const spans = new Int32Array(width + 1);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = ry0; y <= ry1; y += 1) {
    let covered = false;
    let spanMinX = width;
    let spanMaxX = 0;

    for (const [sampleY, sampleColumns] of sampleRows) {
      const scanY = y + sampleY;
      let count = 0;
      let previous = points.length - 1;

      for (let current = 0; current < points.length; current += 1) {
        const a = points[current];
        const b = points[previous];
        previous = current;

        if (!a || !b || (a.y > scanY) === (b.y > scanY)) {
          continue;
        }

        crossings[count] = ((b.x - a.x) * (scanY - a.y)) / (b.y - a.y) + a.x;
        count += 1;
      }

      if (count === 0) {
        continue;
      }

      const sorted = crossings.subarray(0, count);
      sorted.sort();

      for (let index = 0; index < count; index += 1) {
        // Crossings strictly to the right of a sample decide its parity, so the
        // span starting at `sorted[index]` is inside exactly when the number of
        // remaining crossings is odd.
        if (((count - 1 - index) & 1) === 0) {
          continue;
        }

        const low = sorted[index] ?? 0;
        const high = index + 1 < count ? sorted[index + 1] ?? low : Number.POSITIVE_INFINITY;

        for (const sampleX of sampleColumns) {
          const start = Math.max(0, Math.ceil(low - sampleX));
          const end = Math.min(width, Math.ceil(high - sampleX));

          if (end > start) {
            spans[start] += 1;
            spans[end] -= 1;
            if (start < spanMinX) spanMinX = start;
            if (end > spanMaxX) spanMaxX = end;
            covered = true;
          }
        }
      }
    }

    if (!covered) {
      continue;
    }

    const row = y * width;
    let running = 0;
    let rowFirstX = -1;
    let rowLastX = -1;

    for (let x = spanMinX; x < spanMaxX; x += 1) {
      running += spans[x]!;
      spans[x] = 0;

      if (running > 0) {
        data[row + x] = running * invSampleLen;
        if (rowFirstX < 0) rowFirstX = x;
        rowLastX = x;
      }
    }
    spans[spanMaxX] = 0;

    if (rowFirstX >= 0) {
      if (rowFirstX < minX) minX = rowFirstX;
      if (rowLastX > maxX) maxX = rowLastX;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const bounds = maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  const selection = createSelectionFromNormalizedMask(width, height, data, 0, bounds);
  ensureSelectionBlockSummary(selection);
  return selection;
}

// ── 4. Feather and Morphology ────────────────────────────────────────────────

export function featherSelection(selection: Selection, radius: number, edgeLock = true): Selection {
  const sigma = Math.max(0, radius) / 3.5;

  if (sigma <= 0) {
    return cloneSelection(selection);
  }

  const { width, height } = selection;
  const activeBounds = selection.bounds
    ? clampBoundsToCanvas(selection.bounds, width, height)
    : null;

  if (!activeBounds || width <= 0 || height <= 0) {
    const empty = createSelectionFromNormalizedMask(width, height, new Float32Array(selection.data.length), radius, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const kernel = gaussianKernel(sigma);
  const kernelRadius = (kernel.length - 1) / 2;
  const hx0 = Math.max(0, activeBounds.x - kernelRadius);
  const hx1 = Math.min(width - 1, activeBounds.x + activeBounds.w - 1 + kernelRadius);
  const by0 = activeBounds.y;
  const by1 = activeBounds.y + activeBounds.h - 1;
  const vy0 = Math.max(0, by0 - kernelRadius);
  const vy1 = Math.min(height - 1, by1 + kernelRadius);

  const uniformValues = new Float32Array(2);
  let sumOneH = 0;
  for (let k = -kernelRadius; k <= kernelRadius; k += 1) {
    sumOneH += 1 * kernel[k + kernelRadius]!;
  }
  uniformValues[0] = clamp01(sumOneH);
  const uniformOneH = uniformValues[0]!;
  let sumOneV = 0;
  for (let k = -kernelRadius; k <= kernelRadius; k += 1) {
    sumOneV += uniformOneH * kernel[k + kernelRadius]!;
  }
  uniformValues[1] = clamp01(sumOneV);
  const uniformOneV = uniformValues[1]!;

  const { temp, tempChunks, chunkCols } = convolveHorizontalWindow(
    selection.data,
    width,
    hx0,
    hx1,
    by0,
    by1,
    kernel,
    edgeLock,
    uniformOneH,
  );
  const { data: blurred, bounds } = convolveVerticalWindow(
    temp,
    tempChunks,
    chunkCols,
    width,
    height,
    hx0,
    hx1,
    by0,
    by1,
    vy0,
    vy1,
    kernel,
    edgeLock,
    uniformOneV,
  );
  const out = createSelectionFromNormalizedMask(width, height, blurred, radius, bounds);
  ensureSelectionBlockSummary(out);
  return out;
}

/**
 * Below this sigma the exact Gaussian is as fast or faster and exact. Measured
 * on a near-frame ellipse (scripts/bench/featherSelection/measure.ts), 24 MP:
 * exact 166 ms at r10 and 303 ms at r25 against about 280-380 ms for the box path
 * at every radius, so the crossover is near r25 (sigma 7); the exact path also
 * skips uniform chunks that the box passes cannot. Boxes are also coarser at small sigma.
 */
export const FEATHER_FAST_MIN_SIGMA = 7;

/** Kovesi's box sizes that approximate a Gaussian of the given sigma with n boxes. */
function boxesForGauss(sigma: number, n: number): number[] {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl -= 1;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const radii: number[] = [];
  for (let i = 0; i < n; i += 1) radii.push(((i < m ? wl : wu) - 1) / 2);
  return radii;
}

/** Total 1D reach of the 3-box fast feather when `radius` meets `FEATHER_FAST_MIN_SIGMA`, else 0. */
export function featherFastReach(radius: number): number {
  const sigma = Math.max(0, radius) / 3.5;
  if (!Number.isFinite(sigma) || sigma < FEATHER_FAST_MIN_SIGMA) return 0;
  let reach = 0;
  for (const r of boxesForGauss(sigma, 3)) {
    if (r >= 1) reach += r;
  }
  return reach;
}

/** 1D clamp-to-edge running-sum box blur over `src[0..w-1]`, writing `dst[dstOff..dstOff+w-1]`. */
function boxBlurRow(src: Float32Array, dst: Float32Array, dstOff: number, w: number, r: number): void {
  const norm = 1 / (2 * r + 1);
  if (w >= 2 * r + 1) {
    const first = src[0]!;
    const last = src[w - 1]!;
    let sum = first * (r + 1);
    for (let t = 1; t <= r; t += 1) {
      sum += src[t]!;
    }
    dst[dstOff] = sum * norm;
    for (let x = 1; x <= r; x += 1) {
      sum += src[x + r]! - first;
      dst[dstOff + x] = sum * norm;
    }
    const innerEnd = w - r;
    for (let x = r + 1; x < innerEnd; x += 1) {
      sum += src[x + r]! - src[x - r - 1]!;
      dst[dstOff + x] = sum * norm;
    }
    for (let x = innerEnd; x < w; x += 1) {
      sum += last - src[x - r - 1]!;
      dst[dstOff + x] = sum * norm;
    }
    return;
  }

  let sum = 0;
  for (let t = -r; t <= r; t += 1) {
    sum += src[t < 0 ? 0 : t >= w ? w - 1 : t]!;
  }
  dst[dstOff] = sum * norm;
  for (let x = 1; x < w; x += 1) {
    const add = x + r >= w ? w - 1 : x + r;
    const sub = x - r - 1 < 0 ? 0 : x - r - 1;
    sum += src[add]! - src[sub]!;
    dst[dstOff + x] = sum * norm;
  }
}

/**
 * In-place vertical running-sum box blur over `plane` (w x h) using a rolling ring buffer
 * of `min(h, r + 2)` rows so original rows remain intact until they leave the trailing edge.
 */
function boxBlurVInPlace(
  plane: Float32Array,
  w: number,
  h: number,
  r: number,
  colSums: Float64Array,
  ring: Float32Array,
): void {
  const norm = 1 / (2 * r + 1);
  const firstRowCount = r + 1;
  for (let x = 0; x < w; x += 1) {
    colSums[x] = plane[x]! * firstRowCount;
  }
  for (let t = 1; t <= r; t += 1) {
    const rowOff = (t >= h ? h - 1 : t) * w;
    for (let x = 0; x < w; x += 1) {
      colSums[x]! += plane[rowOff + x]!;
    }
  }
  if (h > 1) {
    ring.set(plane.subarray(0, w), 0);
  }
  for (let x = 0; x < w; x += 1) {
    plane[x] = colSums[x]! * norm;
  }
  if (h <= 1) return;

  // `ringSlots = min(h, r + 2)` ensures `saveSlot !== subSlot` and that the overwritten slot
  // (`y - (r + 2)`) is strictly before every future `subRow` (`>= y - r`).
  const ringSlots = Math.min(h, r + 2);
  let saveSlot = 1;
  let subSlot = 0;
  for (let y = 1; y < h; y += 1) {
    const addOff = (y + r >= h ? h - 1 : y + r) * w;
    const subOff = subSlot * w;
    const saveOff = saveSlot * w;
    const yOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const cur = plane[yOff + x]!;
      const s = colSums[x]! + plane[addOff + x]! - ring[subOff + x]!;
      ring[saveOff + x] = cur;
      colSums[x] = s;
      plane[yOff + x] = s * norm;
    }
    saveSlot += 1;
    if (saveSlot === ringSlots) saveSlot = 0;
    if (y >= r + 1) {
      subSlot += 1;
      if (subSlot === ringSlots) subSlot = 0;
    }
  }
}

/** Final vertical box pass streaming directly from `plane` into `out` while computing bounds. */
function boxBlurVToOutput(
  plane: Float32Array,
  out: Float32Array,
  outW: number,
  wh: number,
  width: number,
  outX0: number,
  wy0: number,
  yStart: number,
  yEnd: number,
  r: number,
  colSums: Float64Array,
): SelectionBounds | null {
  const norm = 1 / (2 * r + 1);
  const firstRowCount = r + 1;
  for (let x = 0; x < outW; x += 1) {
    colSums[x] = plane[x]! * firstRowCount;
  }
  for (let t = 1; t <= r; t += 1) {
    const rowOff = (t >= wh ? wh - 1 : t) * outW;
    for (let x = 0; x < outW; x += 1) {
      colSums[x]! += plane[rowOff + x]!;
    }
  }

  let minX = width;
  let minY = wy0 + yEnd;
  let maxX = -1;
  let maxY = -1;

  if (yStart === 0 && yEnd > 0) {
    const dstRow = wy0 * width + outX0;
    let first = -1;
    let last = -1;
    for (let x = 0; x < outW; x += 1) {
      let v = Math.fround(colSums[x]! * norm);
      // Running sums leave float residue where the exact result is zero; flush it.
      if (v < 1e-6) continue;
      if (v > 1) v = 1;
      out[dstRow + x] = v;
      if (first < 0) first = x;
      last = x;
    }
    if (first >= 0) {
      minX = outX0 + first;
      maxX = outX0 + last;
      minY = wy0;
      maxY = wy0;
    }
  }

  for (let y = 1; y < yEnd; y += 1) {
    const addOff = (y + r >= wh ? wh - 1 : y + r) * outW;
    const subOff = (y - r - 1 < 0 ? 0 : y - r - 1) * outW;
    if (y < yStart) {
      for (let x = 0; x < outW; x += 1) {
        colSums[x] = colSums[x]! + plane[addOff + x]! - plane[subOff + x]!;
      }
      continue;
    }
    const dstRow = (wy0 + y) * width + outX0;
    let first = -1;
    let last = -1;
    for (let x = 0; x < outW; x += 1) {
      const s = colSums[x]! + plane[addOff + x]! - plane[subOff + x]!;
      colSums[x] = s;
      let v = Math.fround(s * norm);
      if (v < 1e-6) continue;
      if (v > 1) v = 1;
      out[dstRow + x] = v;
      if (first < 0) first = x;
      last = x;
    }
    if (first >= 0) {
      const gx0 = outX0 + first;
      const gx1 = outX0 + last;
      const gy = wy0 + y;
      if (gx0 < minX) minX = gx0;
      if (gx1 > maxX) maxX = gx1;
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
    }
  }

  return maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Interactive 3-box Gaussian feather: same contract as `featherSelection`
 * (sigma = radius / 3.5, radius <= 0 clones, empty selection gives an empty one,
 * edge lock replicates the canvas border), using three running-sum boxes over the
 * active bounds padded by the boxes' reach so cost is O(W*H) independent of radius.
 * Fuses all horizontal passes per row in L1 scratch rows and runs vertical passes
 * in-place with a rolling ring buffer, eliminating the second full-plane buffer.
 * Small sigma and edgeLock = false keep the exact Gaussian.
 */
export function featherSelectionFast(selection: Selection, radius: number, edgeLock = true): Selection {
  const sigma = Math.max(0, radius) / 3.5;
  if (sigma <= 0) return cloneSelection(selection);
  if (sigma < FEATHER_FAST_MIN_SIGMA || !edgeLock) return featherSelection(selection, radius, edgeLock);

  const { width, height } = selection;
  const b = selection.bounds;
  const x0b = b ? Math.max(0, b.x) : 0;
  const y0b = b ? Math.max(0, b.y) : 0;
  const x1b = b ? Math.min(width, b.x + b.w) : 0;
  const y1b = b ? Math.min(height, b.y + b.h) : 0;
  if (!b || width <= 0 || height <= 0 || x1b <= x0b || y1b <= y0b) {
    const empty = createSelectionFromNormalizedMask(width, height, new Float32Array(selection.data.length), radius, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const radii = boxesForGauss(sigma, 3).filter((r) => r >= 1);
  const reach = radii.reduce((acc, r) => acc + r, 0);
  // Edge lock extends the canvas border outward forever, so the halo of a mask touching a canvas
  // side lives beyond it too. Each pass must see that halo, so on those sides the window grows
  // past the canvas by the full reach and is filled by replicating the border pixel; the window
  // border itself is then constant and a per-pass clamp is exact. Other sides stay inside the canvas.
  const wx0 = x0b === 0 ? -reach : Math.max(0, x0b - reach);
  const wx1 = x1b === width ? width + reach : Math.min(width, x1b + reach);
  const wy0 = y0b === 0 ? -reach : Math.max(0, y0b - reach);
  const wy1 = y1b === height ? height + reach : Math.min(height, y1b + reach);
  const ww = wx1 - wx0;
  const wh = wy1 - wy0;

  // Vertical passes are purely per-column, so `plane` only needs columns inside the canvas `[outX0..outX1)`.
  const outX0 = Math.max(0, wx0);
  const outX1 = Math.min(width, wx1);
  const outW = outX1 - outX0;
  const xStart = outX0 - wx0;
  const xEnd = xStart + outW;
  const yStart = Math.max(0, -wy0);
  const yEnd = Math.min(wh, height - wy0);

  const plane = new Float32Array(outW * wh);
  const rowA = new Float32Array(ww);
  const rowB = new Float32Array(ww);
  const srcData = selection.data;
  const fullRowDirect = xStart === 0 && xEnd === ww;
  const passCount = radii.length;
  let prevSy = -1;

  for (let y = 0; y < wh; y += 1) {
    const sy = Math.min(height - 1, Math.max(0, wy0 + y));
    if (sy < y0b || sy >= y1b) {
      prevSy = sy;
      continue;
    }
    if (y > 0 && sy === prevSy) {
      plane.copyWithin(y * outW, (y - 1) * outW, y * outW);
      continue;
    }
    prevSy = sy;

    const rowOff = sy * width;
    rowA.set(srcData.subarray(rowOff + outX0, rowOff + outX1), xStart);
    if (wx0 < 0) rowA.fill(srcData[rowOff]!, 0, xStart);
    if (wx1 > width) rowA.fill(srcData[rowOff + width - 1]!, xEnd, ww);

    const firstVal = rowA[0]!;
    let uniform = true;
    for (let x = 1; x < ww; x += 1) {
      if (rowA[x] !== firstVal) {
        uniform = false;
        break;
      }
    }
    if (uniform) {
      if (firstVal !== 0) plane.fill(firstVal, y * outW, (y + 1) * outW);
      continue;
    }

    let cur = rowA;
    let next = rowB;
    for (let p = 0; p < passCount - 1; p += 1) {
      boxBlurRow(cur, next, 0, ww, radii[p]!);
      const swap = cur;
      cur = next;
      next = swap;
    }
    const lastR = radii[passCount - 1]!;
    if (fullRowDirect) {
      boxBlurRow(cur, plane, y * outW, ww, lastR);
    } else {
      boxBlurRow(cur, next, 0, ww, lastR);
      plane.set(next.subarray(xStart, xEnd), y * outW);
    }
  }

  const colSums = new Float64Array(outW);
  if (passCount > 1) {
    let maxInPlaceR = 0;
    for (let p = 0; p < passCount - 1; p += 1) {
      if (radii[p]! > maxInPlaceR) maxInPlaceR = radii[p]!;
    }
    const ring = new Float32Array(Math.min(wh, maxInPlaceR + 2) * outW);
    for (let p = 0; p < passCount - 1; p += 1) {
      boxBlurVInPlace(plane, outW, wh, radii[p]!, colSums, ring);
    }
  }

  const out = new Float32Array(width * height);
  const bounds = boxBlurVToOutput(
    plane,
    out,
    outW,
    wh,
    width,
    outX0,
    wy0,
    yStart,
    yEnd,
    radii[passCount - 1]!,
    colSums,
  );
  const result = createSelectionFromNormalizedMask(width, height, out, radius, bounds);
  ensureSelectionBlockSummary(result);
  return result;
}

export function applyFeatherRadius(selection: Selection, radius: number, edgeLock = true): Selection {
  return radius > 0 ? featherSelectionFast(selection, radius, edgeLock) : selection;
}

export function growSelection(selection: Selection, radius: number): Selection {
  return morphSelection(selection, Math.max(0, Math.round(radius)), 'max', false);
}

export function shrinkSelection(selection: Selection, radius: number, edgeLock = true): Selection {
  return morphSelection(selection, Math.max(0, Math.round(radius)), 'min', edgeLock);
}

export function borderSelection(
  selection: Selection,
  radius: number,
  feathered = false,
  grow = growSelection(selection, radius),
  shrink = shrinkSelection(selection, radius, true),
): Selection {
  const data = new Float32Array(selection.width * selection.height);
  const growData = grow.data;
  const shrinkData = shrink.data;

  const active = grow.bounds ? clampBoundsToCanvas(grow.bounds, selection.width, selection.height) : null;
  if (active) {
    const xEnd = active.x + active.w;
    const yEnd = active.y + active.h;
    for (let y = active.y; y < yEnd; y += 1) {
      const row = y * selection.width;
      for (let x = active.x; x < xEnd; x += 1) {
        const index = row + x;
        data[index] = clamp01(growData[index]! - shrinkData[index]!);
      }
    }
  }

  const bounds = active
    ? boundsInWindow(selection.width, data, active.x, active.x + active.w, active.y, active.y + active.h)
    : null;
  const border = createSelectionFromNormalizedMask(selection.width, selection.height, data, 0, bounds);
  if (feathered) {
    return featherSelectionFast(border, radius, true);
  }
  ensureSelectionBlockSummary(border);
  return border;
}

/**
 * 1D Van Herk / Gil-Werman morphological max/min over `pad[0..outLen + 2*radius - 1]`,
 * writing `outLen` outputs in 3 comparisons per element regardless of `radius`.
 */
function vanHerk1D(
  pad: Float32Array,
  pref: Float32Array,
  suff: Float32Array,
  dest: Float32Array,
  destOffset: number,
  outLen: number,
  radius: number,
  isMax: boolean,
): void {
  const kSize = radius * 2 + 1;
  const padLen = outLen + radius * 2;

  for (let blockStart = 0; blockStart < padLen; blockStart += kSize) {
    const blockEnd = Math.min(padLen - 1, blockStart + kSize - 1);
    pref[blockStart] = pad[blockStart]!;
    if (isMax) {
      for (let i = blockStart + 1; i <= blockEnd; i += 1) {
        const a = pref[i - 1]!;
        const b = pad[i]!;
        pref[i] = a >= b ? a : b;
      }
      suff[blockEnd] = pad[blockEnd]!;
      for (let i = blockEnd - 1; i >= blockStart; i -= 1) {
        const a = pad[i]!;
        const b = suff[i + 1]!;
        suff[i] = a >= b ? a : b;
      }
    } else {
      for (let i = blockStart + 1; i <= blockEnd; i += 1) {
        const a = pref[i - 1]!;
        const b = pad[i]!;
        pref[i] = a <= b ? a : b;
      }
      suff[blockEnd] = pad[blockEnd]!;
      for (let i = blockEnd - 1; i >= blockStart; i -= 1) {
        const a = pad[i]!;
        const b = suff[i + 1]!;
        suff[i] = a <= b ? a : b;
      }
    }
  }

  const rightOffset = kSize - 1;
  if (isMax) {
    for (let j = 0; j < outLen; j += 1) {
      const a = suff[j]!;
      const b = pref[j + rightOffset]!;
      dest[destOffset + j] = a >= b ? a : b;
    }
  } else {
    for (let j = 0; j < outLen; j += 1) {
      const a = suff[j]!;
      const b = pref[j + rightOffset]!;
      dest[destOffset + j] = a <= b ? a : b;
    }
  }
}

const MORPH_TILE_MAX = 128;
const MORPH_TILE_MIN = 16;
// Target ~1 MiB cap for vertical Van Herk suffix scratch (262,144 float32s).
const MORPH_SUFFIX_FLOAT_BUDGET = 262_144;

function runHorizontalVanHerk(
  src: Float32Array,
  srcRow: number,
  width: number,
  hx0: number,
  rx: number,
  outside: number,
  isMax: boolean,
  hPad: Float32Array,
  hPref: Float32Array,
  hSuff: Float32Array,
  temp: Float32Array,
  dstRow: number,
  spanTx0: number,
  spanTx1: number,
): void {
  const spanLen = spanTx1 - spanTx0;
  const rawMinX = hx0 + spanTx0 - rx;
  const padLen = spanLen + rx * 2;
  const leftOob = rawMinX < 0 ? Math.min(padLen, -rawMinX) : 0;
  if (leftOob > 0) {
    hPad.fill(outside, 0, leftOob);
  }
  const copyEnd = Math.max(leftOob, Math.min(padLen, width - rawMinX));
  for (let i = leftOob, sx = srcRow + rawMinX + leftOob; i < copyEnd; i += 1, sx += 1) {
    const raw = src[sx]!;
    // Preserves clamp01 semantics exactly (including -0 -> +0 and NaN -> NaN).
    hPad[i] = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
  }
  if (copyEnd < padLen) {
    hPad.fill(outside, copyEnd, padLen);
  }
  vanHerk1D(hPad, hPref, hSuff, temp, dstRow + spanTx0, spanLen, rx, isMax);
}

function morphSelection(selection: Selection, radius: number, mode: 'max' | 'min', edgeLock: boolean): Selection {
  if (radius <= 0) {
    return cloneSelection(selection);
  }

  const { width, height } = selection;
  const activeBounds = selection.bounds
    ? clampBoundsToCanvas(selection.bounds, width, height)
    : null;

  if (!activeBounds || width <= 0 || height <= 0) {
    const empty = createSelectionFromNormalizedMask(width, height, new Float32Array(selection.data.length), selection.feather, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const isMax = mode === 'max';
  const outside = !isMax && edgeLock ? 1 : 0;
  // A radius >= axis length already covers the entire axis plus out-of-bounds padding.
  const rx = Math.min(radius, width);
  const ry = Math.min(radius, height);

  const bx0 = activeBounds.x;
  const bx1 = activeBounds.x + activeBounds.w - 1;
  const by0 = activeBounds.y;
  const by1 = activeBounds.y + activeBounds.h - 1;

  const hx0 = isMax
    ? Math.max(0, bx0 - rx)
    : (bx0 === 0 && outside === 1 ? 0 : bx0 + rx);
  const hx1 = isMax
    ? Math.min(width - 1, bx1 + rx)
    : (bx1 === width - 1 && outside === 1 ? width - 1 : bx1 - rx);
  const outY0 = isMax
    ? Math.max(0, by0 - ry)
    : (by0 === 0 && outside === 1 ? 0 : by0 + ry);
  const outY1 = isMax
    ? Math.min(height - 1, by1 + ry)
    : (by1 === height - 1 && outside === 1 ? height - 1 : by1 - ry);

  if (hx0 > hx1 || outY0 > outY1) {
    const empty = createSelectionFromNormalizedMask(width, height, new Float32Array(selection.data.length), selection.feather, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const tempWidth = hx1 - hx0 + 1;
  const tempHeight = by1 - by0 + 1;
  const temp = new Float32Array(tempWidth * tempHeight);
  const src = selection.data;

  const kSizeY = ry * 2 + 1;
  // Multiple of FEATHER_CHUNK (16) so no horizontal chunk straddles two vertical tiles.
  const tileWCap = Math.max(
    MORPH_TILE_MIN,
    Math.min(MORPH_TILE_MAX, Math.floor(MORPH_SUFFIX_FLOAT_BUDGET / kSizeY) & ~15),
  );
  const tileWMax = Math.min(tempWidth, tileWCap);
  const tileCols = Math.ceil(tempWidth / tileWMax);
  const tileStates = new Uint8Array(tempHeight * tileCols);

  const srcChunkCount = Math.ceil(width / FEATHER_CHUNK);
  const nonZeroPrefix = new Int32Array(srcChunkCount + 1);
  const nonOnePrefix = new Int32Array(srcChunkCount + 1);

  const srcMinX = Math.max(0, hx0 - rx);
  const srcMaxX = Math.min(width - 1, hx1 + rx);
  const scMin = Math.floor(srcMinX / FEATHER_CHUNK);
  const scMax = Math.floor(srcMaxX / FEATHER_CHUNK);
  const rowHasOobX = hx0 - rx < 0 || hx1 + rx >= width;

  const rowPadCap = tempWidth + rx * 2;
  const hPad = new Float32Array(rowPadCap);
  const hPref = new Float32Array(rowPadCap);
  const hSuff = new Float32Array(rowPadCap);

  // Horizontal pass: O(W) per row via merged mixed spans + O(1) prefix chunk skip.
  for (let y = by0; y <= by1; y += 1) {
    const srcRow = y * width;
    const rowIdx = y - by0;
    const dstRow = rowIdx * tempWidth;
    const tileStateRow = rowIdx * tileCols;

    let nzCount = 0;
    let noCount = 0;
    nonZeroPrefix[scMin] = 0;
    nonOnePrefix[scMin] = 0;
    for (let sc = scMin; sc <= scMax; sc += 1) {
      const s0 = sc * FEATHER_CHUNK;
      const s1 = Math.min(width, s0 + FEATHER_CHUNK);
      const rawFirst = src[srcRow + s0]!;
      const first = rawFirst <= 0 ? 0 : rawFirst >= 1 ? 1 : rawFirst;
      let state: number;
      if (first !== 0 && first !== 1) {
        state = CHUNK_MIXED;
      } else {
        let same = true;
        for (let sx = s0 + 1; sx < s1; sx += 1) {
          const raw = src[srcRow + sx]!;
          const v = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
          if (v !== first) {
            same = false;
            break;
          }
        }
        state = same ? (first === 1 ? CHUNK_ONE : CHUNK_ZERO) : CHUNK_MIXED;
      }
      if (state !== CHUNK_ZERO) nzCount += 1;
      if (state !== CHUNK_ONE) noCount += 1;
      nonZeroPrefix[sc + 1] = nzCount;
      nonOnePrefix[sc + 1] = noCount;
    }

    // Uniform-row fast skip: zero writes for all-0 rows, single fill for all-1 rows.
    if (nzCount === 0) {
      continue;
    }
    if (noCount === 0 && (isMax || !rowHasOobX || outside === 1)) {
      temp.fill(1, dstRow, dstRow + tempWidth);
      tileStates.fill(CHUNK_ONE, tileStateRow, tileStateRow + tileCols);
      continue;
    }

    let mixedStart = -1;
    let oneStart = -1;
    for (let t = 0; t < tileCols; t += 1) {
      const tileTx0 = t * tileWMax;
      const tileTx1 = Math.min(tempWidth, tileTx0 + tileWMax);
      const tcStart = Math.floor(tileTx0 / FEATHER_CHUNK);
      const tcEnd = Math.ceil(tileTx1 / FEATHER_CHUNK);
      let tileAllZero = true;
      let tileAllOne = true;

      for (let tc = tcStart; tc < tcEnd; tc += 1) {
        const tx0 = tc * FEATHER_CHUNK;
        const tx1 = Math.min(tileTx1, tx0 + FEATHER_CHUNK);
        const gx0 = hx0 + tx0;
        const gx1 = hx0 + tx1 - 1;
        const rawMinX = gx0 - rx;
        const rawMaxX = gx1 + rx;
        const hasOobX = rawMinX < 0 || rawMaxX >= width;
        const c0 = Math.floor(Math.max(0, rawMinX) / FEATHER_CHUNK);
        const c1 = Math.floor(Math.min(width - 1, rawMaxX) / FEATHER_CHUNK);

        const allZero = nonZeroPrefix[c1 + 1]! === nonZeroPrefix[c0]!;
        const allOne = (isMax || !hasOobX || outside === 1) && nonOnePrefix[c1 + 1]! === nonOnePrefix[c0]!;

        if (allZero) {
          tileAllOne = false;
          if (mixedStart >= 0) {
            runHorizontalVanHerk(src, srcRow, width, hx0, rx, outside, isMax, hPad, hPref, hSuff, temp, dstRow, mixedStart, tx0);
            mixedStart = -1;
          }
          if (oneStart >= 0) {
            temp.fill(1, dstRow + oneStart, dstRow + tx0);
            oneStart = -1;
          }
        } else if (allOne) {
          tileAllZero = false;
          if (mixedStart >= 0) {
            runHorizontalVanHerk(src, srcRow, width, hx0, rx, outside, isMax, hPad, hPref, hSuff, temp, dstRow, mixedStart, tx0);
            mixedStart = -1;
          }
          if (oneStart < 0) {
            oneStart = tx0;
          }
        } else {
          tileAllZero = false;
          tileAllOne = false;
          if (oneStart >= 0) {
            temp.fill(1, dstRow + oneStart, dstRow + tx0);
            oneStart = -1;
          }
          if (mixedStart < 0) {
            mixedStart = tx0;
          }
        }
      }

      tileStates[tileStateRow + t] = tileAllZero ? CHUNK_ZERO : tileAllOne ? CHUNK_ONE : CHUNK_MIXED;
    }

    if (mixedStart >= 0) {
      runHorizontalVanHerk(src, srcRow, width, hx0, rx, outside, isMax, hPad, hPref, hSuff, temp, dstRow, mixedStart, tempWidth);
    }
    if (oneStart >= 0) {
      temp.fill(1, dstRow + oneStart, dstRow + tempWidth);
    }
  }

  // Vertical pass: column-tiled row-major Van Herk (3 comparisons/pixel independent of r).
  const outRows = outY1 - outY0 + 1;
  const padRows = outRows + ry * 2;
  // For rows outside [by0..by1] that can still enter a valid window in [outY0..outY1],
  // their value is always the identity element (0 for max, 1 for edge-locked min).
  const padFill = isMax ? 0 : 1;
  const padState = isMax ? CHUNK_ZERO : CHUNK_ONE;

  const result = new Float32Array(width * height);
  const suffBuf = new Float32Array(kSizeY * tileWMax);
  const prefRow = new Float32Array(tileWMax);
  const pZeroPrefix = new Int32Array(padRows + 1);
  const pOnePrefix = new Int32Array(padRows + 1);
  const pNonZeroPrefix = new Int32Array(padRows + 1);
  const pNonOnePrefix = new Int32Array(padRows + 1);
  const tileOutRowState = new Uint8Array(outRows);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let t = 0; t < tileCols; t += 1) {
    const tx0 = t * tileWMax;
    const tx1 = Math.min(tempWidth, tx0 + tileWMax);
    const tileW = tx1 - tx0;
    const gx0 = hx0 + tx0;
    const gx1 = gx0 + tileW - 1;

    let cZero = 0;
    let cOne = 0;
    let cNonZero = 0;
    let cNonOne = 0;
    for (let p = 0; p < padRows; p += 1) {
      const sy = outY0 - ry + p;
      const st = sy < by0 || sy > by1 ? padState : tileStates[(sy - by0) * tileCols + t]!;
      if (st === CHUNK_ZERO) cZero += 1;
      else cNonZero += 1;
      if (st === CHUNK_ONE) cOne += 1;
      else cNonOne += 1;
      pZeroPrefix[p + 1] = cZero;
      pOnePrefix[p + 1] = cOne;
      pNonZeroPrefix[p + 1] = cNonZero;
      pNonOnePrefix[p + 1] = cNonOne;
    }

    let anyMixedInTile = false;
    for (let j = 0; j < outRows; j += 1) {
      const pEnd = j + kSizeY;
      const allZero = isMax
        ? pNonZeroPrefix[pEnd]! === pNonZeroPrefix[j]!
        : pZeroPrefix[pEnd]! > pZeroPrefix[j]!;
      if (allZero) {
        tileOutRowState[j] = CHUNK_ZERO;
        continue;
      }
      const allOne = isMax
        ? pOnePrefix[pEnd]! > pOnePrefix[j]!
        : pNonOnePrefix[pEnd]! === pNonOnePrefix[j]!;
      if (allOne) {
        tileOutRowState[j] = CHUNK_ONE;
        const y = outY0 + j;
        const dstStart = y * width + gx0;
        result.fill(1, dstStart, dstStart + tileW);
        if (gx0 < minX) minX = gx0;
        if (gx1 > maxX) maxX = gx1;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        continue;
      }
      tileOutRowState[j] = CHUNK_MIXED;
      anyMixedInTile = true;
    }

    if (!anyMixedInTile) {
      continue;
    }

    for (let blockStart = 0; blockStart < outRows; blockStart += kSizeY) {
      const blockEnd = blockStart + kSizeY - 1;
      const jEnd = Math.min(outRows - 1, blockEnd);

      let firstMixedJ = -1;
      let lastMixedJ = -1;
      for (let j = blockStart; j <= jEnd; j += 1) {
        if (tileOutRowState[j] === CHUNK_MIXED) {
          if (firstMixedJ < 0) firstMixedJ = j;
          lastMixedJ = j;
        }
      }
      if (firstMixedJ < 0) {
        continue;
      }

      const firstMixedOffset = firstMixedJ - blockStart;

      // 1. Compute bottom-up suffix max/min for this block into suffBuf.
      const endSy = outY0 - ry + blockEnd;
      const lastSuffBase = (kSizeY - 1) * tileW;
      if (endSy < by0 || endSy > by1) {
        suffBuf.fill(padFill, lastSuffBase, lastSuffBase + tileW);
      } else {
        const tBase = (endSy - by0) * tempWidth + tx0;
        suffBuf.set(temp.subarray(tBase, tBase + tileW), lastSuffBase);
      }

      if (isMax) {
        for (let offset = kSizeY - 2; offset >= firstMixedOffset; offset -= 1) {
          const sy = outY0 - ry + blockStart + offset;
          const curBase = offset * tileW;
          const nextBase = curBase + tileW;
          if (sy < by0 || sy > by1) {
            suffBuf.copyWithin(curBase, nextBase, nextBase + tileW);
          } else {
            const tBase = (sy - by0) * tempWidth + tx0;
            for (let c = 0; c < tileW; c += 1) {
              const a = temp[tBase + c]!;
              const b = suffBuf[nextBase + c]!;
              suffBuf[curBase + c] = a >= b ? a : b;
            }
          }
        }
      } else {
        for (let offset = kSizeY - 2; offset >= firstMixedOffset; offset -= 1) {
          const sy = outY0 - ry + blockStart + offset;
          const curBase = offset * tileW;
          const nextBase = curBase + tileW;
          if (sy < by0 || sy > by1) {
            suffBuf.copyWithin(curBase, nextBase, nextBase + tileW);
          } else {
            const tBase = (sy - by0) * tempWidth + tx0;
            for (let c = 0; c < tileW; c += 1) {
              const a = temp[tBase + c]!;
              const b = suffBuf[nextBase + c]!;
              suffBuf[curBase + c] = a <= b ? a : b;
            }
          }
        }
      }

      // 2. Emit j = blockStart directly from suffBuf[0..tileW - 1] when mixed.
      if (firstMixedJ === blockStart) {
        const y = outY0 + blockStart;
        const dstBase = y * width + gx0;
        let firstC = -1;
        let lastC = -1;
        for (let c = 0; c < tileW; c += 1) {
          const v = suffBuf[c]!;
          if (v > 0) {
            result[dstBase + c] = v;
            if (firstC < 0) firstC = c;
            lastC = c;
          }
        }
        if (firstC >= 0) {
          const fx = gx0 + firstC;
          const lx = gx0 + lastC;
          if (fx < minX) minX = fx;
          if (lx > maxX) maxX = lx;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }

      // 3. Stream top-down prefix over the next block for j = blockStart + 1 .. lastMixedJ.
      if (lastMixedJ > blockStart) {
        const firstPrefSy = outY0 - ry + blockStart + kSizeY;
        if (firstPrefSy < by0 || firstPrefSy > by1) {
          prefRow.fill(padFill, 0, tileW);
        } else {
          const tBase = (firstPrefSy - by0) * tempWidth + tx0;
          prefRow.set(temp.subarray(tBase, tBase + tileW), 0);
        }

        if (isMax) {
          for (let j = blockStart + 1; j <= lastMixedJ; j += 1) {
            if (j > blockStart + 1) {
              const sy = outY0 - ry + j + kSizeY - 1;
              if (sy >= by0 && sy <= by1) {
                const tBase = (sy - by0) * tempWidth + tx0;
                for (let c = 0; c < tileW; c += 1) {
                  const a = prefRow[c]!;
                  const b = temp[tBase + c]!;
                  prefRow[c] = a >= b ? a : b;
                }
              }
            }
            if (tileOutRowState[j] === CHUNK_MIXED) {
              const suffBase = (j - blockStart) * tileW;
              const y = outY0 + j;
              const dstBase = y * width + gx0;
              let firstC = -1;
              let lastC = -1;
              for (let c = 0; c < tileW; c += 1) {
                const a = suffBuf[suffBase + c]!;
                const b = prefRow[c]!;
                const v = a >= b ? a : b;
                if (v > 0) {
                  result[dstBase + c] = v;
                  if (firstC < 0) firstC = c;
                  lastC = c;
                }
              }
              if (firstC >= 0) {
                const fx = gx0 + firstC;
                const lx = gx0 + lastC;
                if (fx < minX) minX = fx;
                if (lx > maxX) maxX = lx;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
        } else {
          for (let j = blockStart + 1; j <= lastMixedJ; j += 1) {
            if (j > blockStart + 1) {
              const sy = outY0 - ry + j + kSizeY - 1;
              if (sy >= by0 && sy <= by1) {
                const tBase = (sy - by0) * tempWidth + tx0;
                for (let c = 0; c < tileW; c += 1) {
                  const a = prefRow[c]!;
                  const b = temp[tBase + c]!;
                  prefRow[c] = a <= b ? a : b;
                }
              }
            }
            if (tileOutRowState[j] === CHUNK_MIXED) {
              const suffBase = (j - blockStart) * tileW;
              const y = outY0 + j;
              const dstBase = y * width + gx0;
              let firstC = -1;
              let lastC = -1;
              for (let c = 0; c < tileW; c += 1) {
                const a = suffBuf[suffBase + c]!;
                const b = prefRow[c]!;
                const v = a <= b ? a : b;
                if (v > 0) {
                  result[dstBase + c] = v;
                  if (firstC < 0) firstC = c;
                  lastC = c;
                }
              }
              if (firstC >= 0) {
                const fx = gx0 + firstC;
                const lx = gx0 + lastC;
                if (fx < minX) minX = fx;
                if (lx > maxX) maxX = lx;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
        }
      }
    }
  }

  const bounds = maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  const morphed = createSelectionFromNormalizedMask(width, height, result, selection.feather, bounds);
  ensureSelectionBlockSummary(morphed);
  return morphed;
}

function gaussianKernel(sigma: number): Float32Array {
  let length = Math.ceil(sigma * 6.5);
  length += (length + 1) % 2;
  const radius = Math.max(1, Math.floor((length - 1) / 2));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;

  for (let index = -radius; index <= radius; index += 1) {
    const value = Math.exp(-(index * index) / (2 * sigma * sigma));
    kernel[index + radius] = value;
    sum += value;
  }

  for (let index = 0; index < kernel.length; index += 1) {
    kernel[index] = (kernel[index] ?? 0) / sum;
  }

  return kernel;
}

const FEATHER_CHUNK = 16;
const CHUNK_ZERO = 0;
const CHUNK_ONE = 1;
const CHUNK_MIXED = 2;

function convolveHorizontalWindow(
  source: Float32Array,
  width: number,
  hx0: number,
  hx1: number,
  by0: number,
  by1: number,
  kernel: Float32Array,
  edgeLock: boolean,
  uniformOneH: number,
): { temp: Float32Array; tempChunks: Uint8Array; chunkCols: number } {
  const tempWidth = hx1 - hx0 + 1;
  const tempHeight = by1 - by0 + 1;
  const temp = new Float32Array(tempWidth * tempHeight);
  const radius = (kernel.length - 1) / 2;

  const srcChunkCount = Math.ceil(width / FEATHER_CHUNK);
  const srcChunks = new Uint8Array(srcChunkCount);
  const chunkCols = Math.ceil(tempWidth / FEATHER_CHUNK);
  const tempChunks = new Uint8Array(tempHeight * chunkCols);

  for (let y = by0; y <= by1; y += 1) {
    const srcRow = y * width;
    const rowIdx = y - by0;
    const dstRow = rowIdx * tempWidth;
    const tempChunkRow = rowIdx * chunkCols;

    for (let sc = 0; sc < srcChunkCount; sc += 1) {
      const s0 = sc * FEATHER_CHUNK;
      const s1 = Math.min(width, s0 + FEATHER_CHUNK);
      const first = source[srcRow + s0]!;
      if (first !== 0 && first !== 1) {
        srcChunks[sc] = CHUNK_MIXED;
        continue;
      }
      let same = true;
      for (let sx = s0 + 1; sx < s1; sx += 1) {
        if (source[srcRow + sx]! !== first) {
          same = false;
          break;
        }
      }
      srcChunks[sc] = same ? (first === 1 ? CHUNK_ONE : CHUNK_ZERO) : CHUNK_MIXED;
    }

    for (let tc = 0; tc < chunkCols; tc += 1) {
      const tx0 = tc * FEATHER_CHUNK;
      const tx1 = Math.min(tempWidth, tx0 + FEATHER_CHUNK);
      const gx0 = hx0 + tx0;
      const gx1 = hx0 + tx1 - 1;

      const rawMinX = gx0 - radius;
      const rawMaxX = gx1 + radius;
      const clampedMinX = Math.max(0, rawMinX);
      const clampedMaxX = Math.min(width - 1, rawMaxX);
      const c0 = Math.floor(clampedMinX / FEATHER_CHUNK);
      const c1 = Math.floor(clampedMaxX / FEATHER_CHUNK);

      let allZero = true;
      let allOne = edgeLock || (rawMinX >= 0 && rawMaxX < width);
      for (let c = c0; c <= c1; c += 1) {
        const state = srcChunks[c]!;
        if (state !== CHUNK_ZERO) allZero = false;
        if (state !== CHUNK_ONE) allOne = false;
        if (!allZero && !allOne) break;
      }

      if (allZero) {
        tempChunks[tempChunkRow + tc] = CHUNK_ZERO;
        continue;
      }

      if (allOne) {
        temp.fill(uniformOneH, dstRow + tx0, dstRow + tx1);
        tempChunks[tempChunkRow + tc] = CHUNK_ONE;
        continue;
      }

      let outAllZero = true;
      let outAllOne = true;
      for (let tx = tx0; tx < tx1; tx += 1) {
        const x = hx0 + tx;
        let value = 0;

        for (let k = -radius; k <= radius; k += 1) {
          const nx = x + k;
          const sampleX = edgeLock ? (nx < 0 ? 0 : nx >= width ? width - 1 : nx) : nx;
          const sample = sampleX < 0 || sampleX >= width ? 0 : source[srcRow + sampleX]!;
          value += sample * kernel[k + radius]!;
        }

        const clamped = clamp01(value);
        temp[dstRow + tx] = clamped;
        const stored = temp[dstRow + tx]!;
        if (stored !== 0) outAllZero = false;
        if (stored !== uniformOneH) outAllOne = false;
      }

      tempChunks[tempChunkRow + tc] = outAllZero ? CHUNK_ZERO : outAllOne ? CHUNK_ONE : CHUNK_MIXED;
    }
  }

  return { temp, tempChunks, chunkCols };
}

function convolveVerticalWindow(
  temp: Float32Array,
  tempChunks: Uint8Array,
  chunkCols: number,
  width: number,
  height: number,
  hx0: number,
  hx1: number,
  by0: number,
  by1: number,
  vy0: number,
  vy1: number,
  kernel: Float32Array,
  edgeLock: boolean,
  uniformOneV: number,
): { data: Float32Array; bounds: SelectionBounds | null } {
  const result = new Float32Array(width * height);
  const tempWidth = hx1 - hx0 + 1;
  const radius = (kernel.length - 1) / 2;
  const acc = new Float64Array(FEATHER_CHUNK);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = vy0; y <= vy1; y += 1) {
    const row = y * width;
    const rawMinY = y - radius;
    const rawMaxY = y + radius;
    const minSampleY = edgeLock ? Math.min(height - 1, Math.max(0, rawMinY)) : rawMinY;
    const maxSampleY = edgeLock ? Math.min(height - 1, Math.max(0, rawMaxY)) : rawMaxY;
    const allInWindowY = (edgeLock || (rawMinY >= 0 && rawMaxY < height))
      && minSampleY >= by0
      && maxSampleY <= by1;
    const overlapMinY = Math.max(by0, minSampleY);
    const overlapMaxY = Math.min(by1, maxSampleY);

    let rowFirstX = -1;
    let rowLastX = -1;

    for (let tc = 0; tc < chunkCols; tc += 1) {
      const tx0 = tc * FEATHER_CHUNK;
      const tx1 = Math.min(tempWidth, tx0 + FEATHER_CHUNK);
      const spanLen = tx1 - tx0;

      let allZero = true;
      let allOne = allInWindowY;
      for (let sy = overlapMinY; sy <= overlapMaxY; sy += 1) {
        const state = tempChunks[(sy - by0) * chunkCols + tc]!;
        if (state !== CHUNK_ZERO) allZero = false;
        if (state !== CHUNK_ONE) allOne = false;
        if (!allZero && !allOne) break;
      }

      if (allZero) {
        continue;
      }

      if (allOne) {
        if (uniformOneV > 0) {
          const gx0 = hx0 + tx0;
          const gx1 = hx0 + tx1 - 1;
          result.fill(uniformOneV, row + gx0, row + gx1 + 1);
          if (rowFirstX < 0) rowFirstX = gx0;
          rowLastX = gx1;
        }
        continue;
      }

      acc.fill(0, 0, spanLen);
      for (let k = -radius; k <= radius; k += 1) {
        const ny = y + k;
        const sampleY = edgeLock ? (ny < 0 ? 0 : ny >= height ? height - 1 : ny) : ny;
        if (sampleY < by0 || sampleY > by1) {
          continue;
        }
        const weight = kernel[k + radius]!;
        const tempBase = (sampleY - by0) * tempWidth + tx0;
        for (let i = 0; i < spanLen; i += 1) {
          acc[i] += temp[tempBase + i]! * weight;
        }
      }

      for (let i = 0; i < spanLen; i += 1) {
        const clamped = clamp01(acc[i]!);
        if (clamped > 0 || Number.isNaN(clamped)) {
          const x = hx0 + tx0 + i;
          result[row + x] = clamped;
          if (clamped > 0) {
            if (rowFirstX < 0) rowFirstX = x;
            rowLastX = x;
          }
        }
      }
    }

    if (rowFirstX >= 0) {
      if (rowFirstX < minX) minX = rowFirstX;
      if (rowLastX > maxX) maxX = rowLastX;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const bounds = maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  return { data: result, bounds };
}

// ── 5. Retained Buffer Accounting ────────────────────────────────────────────

/**
 * Retained-byte accounting for selection masks.
 *
 * A selection's authoritative storage is `Selection.data`, a `Float32Array` of
 * `width × height` — **4 bytes per pixel**, on the JS heap. That is a different
 * cost from a layer mask, whose full-resolution copy is the RGBA8 GPU texture
 * `ResourceManager.uploadMaskData` writes via `maskToRgba8`. The two currently
 * carry the same bytes-per-pixel figure for entirely different reasons — JS heap
 * float storage here, GPU texel storage there — so they must not share a
 * constant even though both are "a mask". (`maskToR8` is the *selection*
 * texture's upload path, not the layer mask's.)
 *
 * On a 6000 × 4000 document one selection mask is 96 MB, against a history
 * budget that believes it has 512 MB to spend.
 */

/** Bytes of the backing allocation retained by a selection, or 0 when absent. */
export function selectionRetainedBytes(selection: Selection | null | undefined): number {
  return selection ? retainedSelectionBufferBytes(selection.data) : 0;
}

export function selectionRetainedBuffer(selection: Selection | null | undefined): SelectionRetainedBuffer | null {
  if (!selection) return null;
  return { buffer: selection.data.buffer, byteLength: retainedSelectionBufferBytes(selection.data) };
}

/**
 * A resizable or growable backing store can expand after a history descriptor
 * is recorded, so the charge is its maximum capacity — see
 * `@/lib/retainedBufferBytes`. Unlike the admission budgets there, this
 * estimator reports the raw capacity: it informs a history size estimate and
 * refuses nothing, so a nonsensical capacity must not become a safe-integer
 * ceiling that would swamp the estimate.
 */
function retainedSelectionBufferBytes(data: Float32Array): number {
  return bufferMaxCapacityBytes(data.buffer);
}

/**
 * Both endpoint documents remain reachable through a history command's
 * closures. Preserve their actual backing allocations; the history estimator
 * deduplicates one union across Undo and Redo.
 */
export function documentPairSelectionBuffers(
  before: Document | null | undefined,
  after: Document | null | undefined,
): readonly SelectionRetainedBuffer[] {
  return [selectionRetainedBuffer(before?.selection), selectionRetainedBuffer(after?.selection)]
    .filter((buffer): buffer is SelectionRetainedBuffer => buffer !== null);
}
