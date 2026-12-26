import type { Selection, SelectionBounds } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { DEFAULT_CANVAS_INK, inkAlpha, inkCasing, readCanvasInk, type CanvasInk } from './canvasInk';
import { overlayPulse, overlayPulseLevel } from './overlayMotion';
import {
  advanceSelectionBlockSummaryBuilder,
  getOrCreateSelectionBlockSummaryBuilder,
  getReducedSelectionPreviewGrid,
  getSelectionBlockSummary,
  SELECTION_BLOCK_INSIDE,
  SELECTION_BLOCK_MIXED,
  SELECTION_BLOCK_OUTSIDE,
  SELECTION_BLOCK_SIZE,
  type IncrementalSelectionBlockSummaryBuilder,
  type ReducedSelectionPreviewGrid,
  type SelectionBlockSummary,
} from '@/model/selectionBlockSummary';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Limits and Boundary Types                     — Segment, raster and time budgets plus the raster-state and boundary union types.
//   2. Large-Selection Coverage and Animated Outline — Block-accelerated screen coverage, edge extraction, and the animated raster ants.
//   3. Contour Chaining                              — Directed cell edges chained into moveTo/lineTo contour ops.
//   4. Boundary Builders                             — Incremental advance plus raster, reduced-grid, and zoomed path boundaries.
//   5. Selection Boundary and Marching Ants          — Per-Selection contour cache, boundary selection, and drawMarchingAnts.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Limits and Boundary Types ─────────────────────────────────────────────

const MAX_SELECTION_BOUNDARY_SEGMENTS = 200_000;
const MAX_REDUCED_PREVIEW_BOUNDARY_SEGMENTS = 40_000;
const MAX_SELECTION_BOUNDARY_RASTER_PIXELS = 4_000_000;
const LARGE_SELECTION_AREA_THRESHOLD = 500_000;
const BOUNDARY_INITIAL_BUDGET_MS = 8;
const BOUNDARY_SLICE_BUDGET_MS = 8;

export interface AnimatedSelectionRasterState {
  readonly appearance: 'committed' | 'preview';
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly drawHeight: number;
  readonly drawWidth: number;
  readonly rasterScale: number;
  readonly rasterScaleX: number;
  readonly rasterScaleY: number;
  readonly width: number;
  readonly height: number;
  readonly screenMinX: number;
  readonly screenMaxX: number;
  readonly screenMinY: number;
  readonly screenMaxY: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly sourceData: Float32Array;
  readonly zoomX: number;
  readonly zoomY: number;
  readonly panX: number;
  readonly panY: number;
  readonly selection: Selection | null;
  readonly coverage: Uint8Array;
  /** Coverage of the one-pixel ring just outside the raster, so a selection running off screen draws no ants on the frame. */
  readonly borderHalos: ScreenCoverageBorderHalos;
  readonly imageData: ImageData;
  edgeIndices: Uint32Array;
  edgePhase: Uint8Array;
  dirtyMinX: number;
  dirtyMinY: number;
  dirtyMaxX: number;
  dirtyMaxY: number;
  paintedStep: number;
  paintedInk: string;
  summaryBuilder: IncrementalSelectionBlockSummaryBuilder | null;
  nextExactRow: number;
  complete: boolean;
}

export type SelectionBoundary =
  | { readonly kind: 'path'; readonly path: Path2D }
  | {
    readonly canvas: HTMLCanvasElement;
    readonly drawHeight: number;
    readonly drawWidth: number;
    readonly kind: 'raster';
  }
  | {
    readonly kind: 'animated-raster';
    readonly state: AnimatedSelectionRasterState;
  };

// ── 2. Large-Selection Coverage and Animated Outline ─────────────────────────

/** Selected flags for the cells one pixel past each raster edge: left/right per row, top/bottom per column. */
export interface ScreenCoverageBorderHalos {
  readonly left: Uint8Array;
  readonly right: Uint8Array;
  readonly top: Uint8Array;
  readonly bottom: Uint8Array;
}

function sourceRangeSelected(
  sourceData: Float32Array,
  sourceWidth: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  for (let sourceY = minY; sourceY <= maxY; sourceY += 1) {
    const row = sourceY * sourceWidth;
    for (let sourceX = minX; sourceX <= maxX; sourceX += 1) {
      if ((sourceData[row + sourceX] ?? 0) >= 0.5) return true;
    }
  }
  return false;
}

/**
 * Evaluates the same any-selected-source-pixel rule as the coverage builders for the virtual cells at
 * x = -1, x = width, y = -1 and y = height. A cell past the true document edge maps to an empty source
 * range and stays 0, so the canvas border still gets ants when it is on screen.
 */
export function buildScreenCoverageBorderHalos(options: {
  readonly width: number;
  readonly height: number;
  readonly screenMinX: number;
  readonly screenMaxX: number;
  readonly screenMinY: number;
  readonly screenMaxY: number;
  readonly rasterScaleX: number;
  readonly rasterScaleY: number;
  readonly panX: number;
  readonly panY: number;
  readonly zoomX: number;
  readonly zoomY: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly sourceData: Float32Array;
}): ScreenCoverageBorderHalos {
  const { width, height, rasterScaleX, rasterScaleY, panX, panY, zoomX, zoomY, sourceWidth, sourceHeight, sourceData } = options;
  const halos = {
    left: new Uint8Array(height),
    right: new Uint8Array(height),
    top: new Uint8Array(width),
    bottom: new Uint8Array(width),
  };
  const columnRange = (x: number): [number, number] => [
    Math.max(0, Math.floor((x / rasterScaleX - panX) / zoomX)),
    Math.min(sourceWidth - 1, Math.ceil(((x + 1) / rasterScaleX - panX) / zoomX) - 1),
  ];
  const rowRange = (y: number): [number, number] => [
    Math.max(0, Math.floor((y / rasterScaleY - panY) / zoomY)),
    Math.min(sourceHeight - 1, Math.ceil(((y + 1) / rasterScaleY - panY) / zoomY) - 1),
  ];
  const fillColumn = (target: Uint8Array, x: number) => {
    const [minX, maxX] = columnRange(x);
    if (maxX < minX) return;
    for (let y = options.screenMinY; y <= options.screenMaxY; y += 1) {
      const [minY, maxY] = rowRange(y);
      if (maxY >= minY && sourceRangeSelected(sourceData, sourceWidth, minX, maxX, minY, maxY)) target[y] = 1;
    }
  };
  const fillRow = (target: Uint8Array, y: number) => {
    const [minY, maxY] = rowRange(y);
    if (maxY < minY) return;
    for (let x = options.screenMinX; x <= options.screenMaxX; x += 1) {
      const [minX, maxX] = columnRange(x);
      if (maxX >= minX && sourceRangeSelected(sourceData, sourceWidth, minX, maxX, minY, maxY)) target[x] = 1;
    }
  };
  // Only a coverage range clamped to the raster edge can touch that edge's halo.
  if (options.screenMinX === 0) fillColumn(halos.left, -1);
  if (options.screenMaxX === width - 1) fillColumn(halos.right, width);
  if (options.screenMinY === 0) fillRow(halos.top, -1);
  if (options.screenMaxY === height - 1) fillRow(halos.bottom, height);
  return halos;
}

function createPath2D(): Path2D {
  if (typeof Path2D === 'function') {
    return new Path2D();
  }
  return {
    moveTo() {},
    lineTo() {},
  } as unknown as Path2D;
}

/**
 * Evaluates screen-pixel selection coverage over `[rowStart..rowEnd]` using an
 * `8×8` `SelectionBlockSummary` so interior and exterior blocks skip per-pixel
 * mask reads while mixed contour blocks evaluate the exact `>= 0.5` rule.
 */
export function buildBlockAcceleratedScreenCoverage(options: {
  readonly coverage: Uint8Array;
  readonly width: number;
  readonly screenMinX: number;
  readonly screenMaxX: number;
  readonly rowStart: number;
  readonly rowEnd: number;
  readonly rasterScale: number;
  readonly rasterScaleX?: number;
  readonly rasterScaleY?: number;
  readonly panX: number;
  readonly panY: number;
  readonly zoomX: number;
  readonly zoomY: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly sourceData: Float32Array;
  readonly summary: SelectionBlockSummary | null;
  readonly budgetMs?: number;
  readonly now?: () => number;
}): number {
  const {
    coverage,
    width,
    screenMinX,
    screenMaxX,
    rowStart,
    rowEnd,
    rasterScale,
    panX,
    panY,
    zoomX,
    zoomY,
    sourceWidth,
    sourceHeight,
    sourceData,
    summary,
  } = options;
  const scaleX = options.rasterScaleX ?? rasterScale;
  const scaleY = options.rasterScaleY ?? rasterScale;
  const now = options.now ?? (() => performance.now());
  const deadline = options.budgetMs !== undefined ? now() + Math.max(0.5, options.budgetMs) : Number.POSITIVE_INFINITY;

  // The X-to-source mapping does not depend on the row, so compute it once
  // per call instead of once per pixel (same expressions, so bit-identical).
  const spanW = Math.max(0, screenMaxX - screenMinX + 1);
  const minXs = new Int32Array(spanW);
  const maxXs = new Int32Array(spanW);
  for (let i = 0; i < spanW; i += 1) {
    const x = screenMinX + i;
    const screenLeft = x / scaleX;
    const screenRight = (x + 1) / scaleX;
    minXs[i] = Math.max(0, Math.floor((screenLeft - panX) / zoomX));
    maxXs[i] = Math.min(sourceWidth - 1, Math.ceil((screenRight - panX) / zoomX) - 1);
  }

  for (let y = rowStart; y <= rowEnd; y += 1) {
    const screenTop = y / scaleY;
    const screenBottom = (y + 1) / scaleY;
    const minY = Math.max(0, Math.floor((screenTop - panY) / zoomY));
    const maxY = Math.min(sourceHeight - 1, Math.ceil((screenBottom - panY) / zoomY) - 1);
    const dstRow = y * width;

    if (maxY < minY) {
      coverage.fill(0, dstRow + screenMinX, dstRow + screenMaxX + 1);
    } else if (summary) {
      const by0 = minY >> 3;
      const by1 = maxY >> 3;
      const states = summary.states;
      const cols = summary.cols;
      const singleBlockRow = by0 === by1;
      const singleRowBase = by0 * cols;

      for (let x = screenMinX; x <= screenMaxX; x += 1) {
        const minX = minXs[x - screenMinX]!;
        const maxX = maxXs[x - screenMinX]!;
        if (maxX < minX) {
          coverage[dstRow + x] = 0;
          continue;
        }

        const bx0 = minX >> 3;
        const bx1 = maxX >> 3;
        let selected = false;

        if (singleBlockRow && bx0 === bx1) {
          // Single-block fast path: a screen pixel covering one 8x8 block.
          const blockState = states[singleRowBase + bx0]!;
          if (blockState === SELECTION_BLOCK_INSIDE) {
            coverage[dstRow + x] = 1;
            continue;
          }
          if (blockState !== SELECTION_BLOCK_MIXED) {
            coverage[dstRow + x] = 0;
            continue;
          }
        }

        let hasMixed = false;

        for (let by = by0; by <= by1 && !selected; by += 1) {
          const blockRow = by * cols;
          for (let bx = bx0; bx <= bx1; bx += 1) {
            const blockState = states[blockRow + bx]!;
            if (blockState === SELECTION_BLOCK_INSIDE) {
              selected = true;
              break;
            }
            if (blockState === SELECTION_BLOCK_MIXED) {
              hasMixed = true;
            }
          }
        }

        if (!selected && hasMixed) {
          for (let by = by0; by <= by1 && !selected; by += 1) {
            const blockRow = by * cols;
            const sy0 = Math.max(minY, by * SELECTION_BLOCK_SIZE);
            const sy1 = Math.min(maxY, (by + 1) * SELECTION_BLOCK_SIZE - 1);

            for (let bx = bx0; bx <= bx1 && !selected; bx += 1) {
              if (states[blockRow + bx] !== SELECTION_BLOCK_MIXED) {
                continue;
              }
              const sx0 = Math.max(minX, bx * SELECTION_BLOCK_SIZE);
              const sx1 = Math.min(maxX, (bx + 1) * SELECTION_BLOCK_SIZE - 1);

              for (let sy = sy0; sy <= sy1 && !selected; sy += 1) {
                const srcRow = sy * sourceWidth;
                for (let sx = sx0; sx <= sx1; sx += 1) {
                  if ((sourceData[srcRow + sx] ?? 0) >= 0.5) {
                    selected = true;
                    break;
                  }
                }
              }
            }
          }
        }

        coverage[dstRow + x] = selected ? 1 : 0;
      }
    } else {
      for (let x = screenMinX; x <= screenMaxX; x += 1) {
        const minX = minXs[x - screenMinX]!;
        const maxX = maxXs[x - screenMinX]!;
        if (maxX < minX) {
          coverage[dstRow + x] = 0;
          continue;
        }

        let selected = false;
        for (let sourceY = minY; sourceY <= maxY && !selected; sourceY += 1) {
          const row = sourceY * sourceWidth;
          for (let sourceX = minX; sourceX <= maxX; sourceX += 1) {
            if ((sourceData[row + sourceX] ?? 0) >= 0.5) {
              selected = true;
              break;
            }
          }
        }
        coverage[dstRow + x] = selected ? 1 : 0;
      }
    }

    if (y > rowStart && ((y - rowStart) & 31) === 31 && y < rowEnd && now() >= deadline) {
      return y + 1;
    }
  }

  return rowEnd + 1;
}

function buildCoarseCenterScreenCoverage(
  coverage: Uint8Array,
  width: number,
  screenMinX: number,
  screenMaxX: number,
  screenMinY: number,
  screenMaxY: number,
  rasterScaleX: number,
  rasterScaleY: number,
  panX: number,
  panY: number,
  zoomX: number,
  zoomY: number,
  sourceWidth: number,
  sourceHeight: number,
  sourceData: Float32Array,
): void {
  for (let y = screenMinY; y <= screenMaxY; y += 1) {
    const centerScreenY = (y + 0.5) / rasterScaleY;
    const sourceY = Math.floor((centerScreenY - panY) / zoomY);
    const dstRow = y * width;
    if (sourceY < 0 || sourceY >= sourceHeight) {
      coverage.fill(0, dstRow + screenMinX, dstRow + screenMaxX + 1);
      continue;
    }

    const srcRow = sourceY * sourceWidth;
    for (let x = screenMinX; x <= screenMaxX; x += 1) {
      const centerScreenX = (x + 0.5) / rasterScaleX;
      const sourceX = Math.floor((centerScreenX - panX) / zoomX);
      coverage[dstRow + x] = (
        sourceX >= 0
        && sourceX < sourceWidth
        && (sourceData[srcRow + sourceX] ?? 0) >= 0.5
      ) ? 1 : 0;
    }
  }
}

/**
 * Computes a dash phase aligned to the local edge tangent so zooming does not
 * invert horizontal or vertical dashes on perpendicular screen-pixel motion,
 * and diagonal boundaries remain dashed along both +45° and -45° slopes.
 */
function boundaryTangentPhase(
  x: number,
  y: number,
  left: boolean,
  right: boolean,
  up: boolean,
  down: boolean,
): number {
  if (left && right) {
    return x & 7;
  }
  if (up && down) {
    return y & 7;
  }
  if ((right && down && !left && !up) || (left && up && !right && !down)) {
    return ((x - y) >> 1) & 7;
  }
  return ((x + y) >> 1) & 7;
}

export function extractScreenCoverageBoundaryEdges(
  coverage: Uint8Array,
  width: number,
  height: number,
  screenMinX: number,
  screenMaxX: number,
  screenMinY: number,
  maxValidY: number,
  borderHalos?: ScreenCoverageBorderHalos,
): {
  readonly edgeIndices: Uint32Array;
  readonly edgePhase: Uint8Array;
  readonly dirtyMinX: number;
  readonly dirtyMinY: number;
  readonly dirtyMaxX: number;
  readonly dirtyMaxY: number;
} {
  const clampedMaxY = Math.min(height - 1, maxValidY);
  // One pass: collect into growable arrays, then trim to the exact length.
  let capacity = 1024;
  let indices = new Uint32Array(capacity);
  let phases = new Uint8Array(capacity);
  let cursor = 0;
  let dirtyMinX = width;
  let dirtyMinY = height;
  let dirtyMaxX = -1;
  let dirtyMaxY = -1;

  for (let y = screenMinY; y <= clampedMaxY; y += 1) {
    const row = y * width;
    for (let x = screenMinX; x <= screenMaxX; x += 1) {
      const index = row + x;
      if (!coverage[index]) continue;

      const left = x > 0 ? coverage[index - 1] !== 0 : borderHalos?.left[y] === 1;
      const right = x + 1 < width ? coverage[index + 1] !== 0 : borderHalos?.right[y] === 1;
      const up = y > 0 ? coverage[index - width] !== 0 : borderHalos?.top[x] === 1;
      const down = y + 1 < height ? coverage[index + width] !== 0 : borderHalos?.bottom[x] === 1;
      if (!left || !right || !up || !down) {
        if (cursor === capacity) {
          capacity *= 2;
          const grownIndices = new Uint32Array(capacity);
          grownIndices.set(indices);
          indices = grownIndices;
          const grownPhases = new Uint8Array(capacity);
          grownPhases.set(phases);
          phases = grownPhases;
        }
        indices[cursor] = index;
        phases[cursor] = boundaryTangentPhase(x, y, left, right, up, down);
        cursor += 1;
        if (x < dirtyMinX) dirtyMinX = x;
        if (x > dirtyMaxX) dirtyMaxX = x;
        if (y < dirtyMinY) dirtyMinY = y;
        if (y > dirtyMaxY) dirtyMaxY = y;
      }
    }
  }

  if (cursor === 0) {
    return {
      edgeIndices: new Uint32Array(0),
      edgePhase: new Uint8Array(0),
      dirtyMinX: 0,
      dirtyMinY: 0,
      dirtyMaxX: -1,
      dirtyMaxY: -1,
    };
  }

  return {
    edgeIndices: indices.slice(0, cursor),
    edgePhase: phases.slice(0, cursor),
    dirtyMinX,
    dirtyMinY,
    dirtyMaxX,
    dirtyMaxY,
  };
}

function clearPreviousEdgesInImageData(state: AnimatedSelectionRasterState): void {
  const data = state.imageData.data;
  const prevEdges = state.edgeIndices;
  for (let i = 0; i < prevEdges.length; i += 1) {
    const pixel = prevEdges[i]! * 4;
    data[pixel] = 0;
    data[pixel + 1] = 0;
    data[pixel + 2] = 0;
    data[pixel + 3] = 0;
  }
}

function rebuildAnimatedRasterEdges(state: AnimatedSelectionRasterState, maxValidY: number): void {
  const prevMinX = state.dirtyMinX;
  const prevMinY = state.dirtyMinY;
  const prevMaxX = state.dirtyMaxX;
  const prevMaxY = state.dirtyMaxY;
  clearPreviousEdgesInImageData(state);

  const extracted = extractScreenCoverageBoundaryEdges(
    state.coverage,
    state.width,
    state.height,
    state.screenMinX,
    state.screenMaxX,
    state.screenMinY,
    maxValidY,
    state.borderHalos,
  );
  state.edgeIndices = extracted.edgeIndices;
  state.edgePhase = extracted.edgePhase;

  if (prevMaxX >= prevMinX && prevMaxY >= prevMinY) {
    if (extracted.dirtyMaxX >= extracted.dirtyMinX) {
      state.dirtyMinX = Math.min(prevMinX, extracted.dirtyMinX);
      state.dirtyMinY = Math.min(prevMinY, extracted.dirtyMinY);
      state.dirtyMaxX = Math.max(prevMaxX, extracted.dirtyMaxX);
      state.dirtyMaxY = Math.max(prevMaxY, extracted.dirtyMaxY);
    } else {
      state.dirtyMinX = prevMinX;
      state.dirtyMinY = prevMinY;
      state.dirtyMaxX = prevMaxX;
      state.dirtyMaxY = prevMaxY;
    }
  } else {
    state.dirtyMinX = extracted.dirtyMinX;
    state.dirtyMinY = extracted.dirtyMinY;
    state.dirtyMaxX = extracted.dirtyMaxX;
    state.dirtyMaxY = extracted.dirtyMaxY;
  }

  state.paintedStep = -1;
}

function lowerBoundIndex(values: Uint32Array, target: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Re-extracts edges only for rows `[bandY0..bandY1]` (the caller includes the
 * one-row halo above and below the rows whose coverage changed) and splices
 * them into the row-major sorted edge list. Result equals a full extraction.
 */
function rebuildAnimatedRasterEdgesBand(
  state: AnimatedSelectionRasterState,
  bandY0: number,
  bandY1: number,
): void {
  const y0 = Math.max(state.screenMinY, bandY0);
  const y1 = Math.min(state.screenMaxY, bandY1, state.height - 1);
  if (y1 < y0) {
    return;
  }

  const prevIndices = state.edgeIndices;
  const prevPhase = state.edgePhase;
  const lo = lowerBoundIndex(prevIndices, y0 * state.width);
  const hi = lowerBoundIndex(prevIndices, (y1 + 1) * state.width);

  const data = state.imageData.data;
  for (let i = lo; i < hi; i += 1) {
    const pixel = prevIndices[i]! * 4;
    data[pixel] = 0;
    data[pixel + 1] = 0;
    data[pixel + 2] = 0;
    data[pixel + 3] = 0;
  }

  const band = extractScreenCoverageBoundaryEdges(
    state.coverage,
    state.width,
    state.height,
    state.screenMinX,
    state.screenMaxX,
    y0,
    y1,
    state.borderHalos,
  );

  const tail = prevIndices.length - hi;
  const total = lo + band.edgeIndices.length + tail;
  const nextIndices = new Uint32Array(total);
  const nextPhase = new Uint8Array(total);
  nextIndices.set(prevIndices.subarray(0, lo), 0);
  nextPhase.set(prevPhase.subarray(0, lo), 0);
  nextIndices.set(band.edgeIndices, lo);
  nextPhase.set(band.edgePhase, lo);
  nextIndices.set(prevIndices.subarray(hi), lo + band.edgeIndices.length);
  nextPhase.set(prevPhase.subarray(hi), lo + band.edgeIndices.length);
  state.edgeIndices = nextIndices;
  state.edgePhase = nextPhase;

  // Edges outside the band already sit inside the previous dirty rect, so the
  // union with the band bounds equals the union with a full extraction.
  if (band.dirtyMaxX >= band.dirtyMinX) {
    if (state.dirtyMaxX >= state.dirtyMinX && state.dirtyMaxY >= state.dirtyMinY) {
      state.dirtyMinX = Math.min(state.dirtyMinX, band.dirtyMinX);
      state.dirtyMinY = Math.min(state.dirtyMinY, band.dirtyMinY);
      state.dirtyMaxX = Math.max(state.dirtyMaxX, band.dirtyMaxX);
      state.dirtyMaxY = Math.max(state.dirtyMaxY, band.dirtyMaxY);
    } else {
      state.dirtyMinX = band.dirtyMinX;
      state.dirtyMinY = band.dirtyMinY;
      state.dirtyMaxX = band.dirtyMaxX;
      state.dirtyMaxY = band.dirtyMaxY;
    }
  }
  state.paintedStep = -1;
}

/** A raster outline writes bytes, so the preview ink is split into channels here. */
function inkChannels({ ink }: CanvasInk): readonly [number, number, number] {
  const value = Number.parseInt((/^#([0-9a-f]{6})$/iu.exec(ink) ?? /^#([0-9a-f]{6})$/iu.exec(DEFAULT_CANVAS_INK.ink)!)[1]!, 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

function paintAnimatedRasterPhase(state: AnimatedSelectionRasterState, phase: number, ink: CanvasInk): void {
  const step = ((Math.floor(phase) % 8) + 8) % 8;
  if (state.paintedStep === step && state.paintedInk === ink.ink) {
    return;
  }
  state.paintedStep = step;
  state.paintedInk = ink.ink;

  const edges = state.edgeIndices;
  const phases = state.edgePhase;
  const data = state.imageData.data;

  if (state.appearance === 'preview') {
    const on = inkChannels(ink);
    const casing = [14, 14, 16] as const;
    for (let i = 0; i < edges.length; i += 1) {
      const pixel = edges[i]! * 4;
      const inked = ((phases[i]! - step) & 7) >= PREVIEW_DASH[1];
      const [red, green, blue] = inked ? on : casing;
      data[pixel] = red;
      data[pixel + 1] = green;
      data[pixel + 2] = blue;
      data[pixel + 3] = Math.round(255 * (inked ? PREVIEW_INK_ALPHA : PREVIEW_CASING_ALPHA));
    }
  } else {
    for (let i = 0; i < edges.length; i += 1) {
      const pixel = edges[i]! * 4;
      const light = ((phases[i]! - step) & 7) < 4;
      const channel = light ? 255 : 0;
      data[pixel] = channel;
      data[pixel + 1] = channel;
      data[pixel + 2] = channel;
      data[pixel + 3] = light ? 242 : 230;
    }
  }

  if (state.dirtyMaxX >= state.dirtyMinX && state.dirtyMaxY >= state.dirtyMinY) {
    state.context.putImageData(
      state.imageData,
      0,
      0,
      state.dirtyMinX,
      state.dirtyMinY,
      state.dirtyMaxX - state.dirtyMinX + 1,
      state.dirtyMaxY - state.dirtyMinY + 1,
    );
  }
}

// ── 3. Contour Chaining ──────────────────────────────────────────────────────

/**
 * Advances an incrementally built selection boundary by at most `budgetMs` on a
 * single animation frame. Returns `true` when new outline data was produced so
 * the caller repaints even under `prefers-reduced-motion`.
 */
export interface SelectionCanvasSize {
  readonly width: number;
  readonly height: number;
  readonly dpr?: number;
}

const CONTOUR_DX = [1, 0, -1, 0] as const;
const CONTOUR_DY = [0, 1, 0, -1] as const;

interface DirectedEdgeCollector {
  startX: Int32Array;
  startY: Int32Array;
  dirs: Uint8Array;
  count: number;
  readonly maxEdges: number;
}

function createDirectedEdgeCollector(maxEdges: number, initialCapacity = 1024): DirectedEdgeCollector {
  const cap = Math.min(maxEdges + 1, Math.max(16, initialCapacity));
  return {
    startX: new Int32Array(cap),
    startY: new Int32Array(cap),
    dirs: new Uint8Array(cap),
    count: 0,
    maxEdges,
  };
}

function pushDirectedEdge(
  collector: DirectedEdgeCollector,
  x: number,
  y: number,
  dir: number,
): boolean {
  const nextCount = collector.count + 1;
  if (nextCount > collector.maxEdges) {
    return false;
  }
  if (nextCount > collector.dirs.length) {
    const grownCap = Math.min(collector.maxEdges + 1, collector.dirs.length * 2);
    const grownX = new Int32Array(grownCap);
    const grownY = new Int32Array(grownCap);
    const grownDirs = new Uint8Array(grownCap);
    grownX.set(collector.startX);
    grownY.set(collector.startY);
    grownDirs.set(collector.dirs);
    collector.startX = grownX;
    collector.startY = grownY;
    collector.dirs = grownDirs;
  }
  const idx = collector.count;
  collector.startX[idx] = x;
  collector.startY[idx] = y;
  collector.dirs[idx] = dir;
  collector.count = nextCount;
  return true;
}

function collectCellBoundaryEdges(
  collector: DirectedEdgeCollector,
  x: number,
  y: number,
  value: boolean,
  right: boolean,
  down: boolean,
): boolean {
  if (value && y === 0 && !pushDirectedEdge(collector, x, y, 0)) {
    return false;
  }
  if (value && x === 0 && !pushDirectedEdge(collector, x, y + 1, 3)) {
    return false;
  }
  if (value !== right) {
    if (value) {
      if (!pushDirectedEdge(collector, x + 1, y, 1)) return false;
    } else if (!pushDirectedEdge(collector, x + 1, y + 1, 3)) {
      return false;
    }
  }
  if (value !== down) {
    if (value) {
      if (!pushDirectedEdge(collector, x + 1, y + 1, 2)) return false;
    } else if (!pushDirectedEdge(collector, x, y + 1, 0)) {
      return false;
    }
  }
  return true;
}

/**
 * Chains directed unit grid edges into continuous polylines and merges colinear
 * runs so `Path2D` dash patterns advance smoothly around contours instead of
 * restarting at every document pixel. Output triples are `[op, x, y]` where
 * `op === 0` is `moveTo` and `op === 1` is `lineTo`.
 */
function chainDirectedEdgesToOps(collector: DirectedEdgeCollector): Int32Array {
  const count = collector.count;
  if (count === 0) {
    return new Int32Array(0);
  }

  let tableSize = 16;
  const minTable = count * 3;
  while (tableSize < minTable) {
    tableSize <<= 1;
  }
  const mask = tableSize - 1;
  const vertUsed = new Uint8Array(tableSize);
  const vertX = new Int32Array(tableSize);
  const vertY = new Int32Array(tableSize);
  const vertHead = new Int32Array(tableSize);
  vertHead.fill(-1);
  const vertIn = new Uint8Array(tableSize);
  const vertOut = new Uint8Array(tableSize);

  const internVertex = (x: number, y: number): number => {
    let slot = ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) & mask;
    while (vertUsed[slot]) {
      if (vertX[slot] === x && vertY[slot] === y) {
        return slot;
      }
      slot = (slot + 1) & mask;
    }
    vertUsed[slot] = 1;
    vertX[slot] = x;
    vertY[slot] = y;
    return slot;
  };

  const edgeU = new Int32Array(count);
  const edgeV = new Int32Array(count);
  const nextOut = new Int32Array(count);
  const used = new Uint8Array(count);
  const { startX, startY, dirs } = collector;

  for (let e = 0; e < count; e += 1) {
    const x0 = startX[e]!;
    const y0 = startY[e]!;
    const dir = dirs[e]!;
    const u = internVertex(x0, y0);
    const v = internVertex(x0 + CONTOUR_DX[dir]!, y0 + CONTOUR_DY[dir]!);
    edgeU[e] = u;
    edgeV[e] = v;
    vertOut[u] = (vertOut[u] ?? 0) + 1;
    vertIn[v] = (vertIn[v] ?? 0) + 1;
  }

  for (let e = count - 1; e >= 0; e -= 1) {
    const u = edgeU[e]!;
    nextOut[e] = vertHead[u]!;
    vertHead[u] = e;
  }

  const ops = new Int32Array(count * 6);
  let opsOffset = 0;

  const traceContour = (startEdge: number): void => {
    used[startEdge] = 1;
    const startSlot = edgeU[startEdge]!;
    vertOut[startSlot] = (vertOut[startSlot] ?? 1) - 1;
    let curSlot = edgeV[startEdge]!;
    vertIn[curSlot] = (vertIn[curSlot] ?? 1) - 1;

    const loopMoveOffset = opsOffset;
    ops[opsOffset] = 0;
    ops[opsOffset + 1] = vertX[startSlot]!;
    ops[opsOffset + 2] = vertY[startSlot]!;
    opsOffset += 3;

    const initialDir = dirs[startEdge]!;
    let runDir = initialDir;
    while (curSlot !== startSlot) {
      let chosen = -1;
      let chosenRank = 4;
      for (let cand = vertHead[curSlot]!; cand !== -1; cand = nextOut[cand]!) {
        if (used[cand]) continue;
        const outDir = dirs[cand]!;
        const turn = (outDir - runDir) & 3;
        const rank = turn === 1 ? 0 : turn === 0 ? 1 : turn === 3 ? 2 : 3;
        if (rank < chosenRank) {
          chosen = cand;
          chosenRank = rank;
          if (rank === 0) break;
        }
      }
      if (chosen === -1) {
        break;
      }
      used[chosen] = 1;
      vertOut[curSlot] = (vertOut[curSlot] ?? 1) - 1;
      const nextDir = dirs[chosen]!;
      if (nextDir !== runDir) {
        ops[opsOffset] = 1;
        ops[opsOffset + 1] = vertX[curSlot]!;
        ops[opsOffset + 2] = vertY[curSlot]!;
        opsOffset += 3;
        runDir = nextDir;
      }
      curSlot = edgeV[chosen]!;
      vertIn[curSlot] = (vertIn[curSlot] ?? 1) - 1;
    }

    if (curSlot === startSlot && runDir === initialDir && opsOffset > loopMoveOffset + 3) {
      const cornerX = ops[loopMoveOffset + 4]!;
      const cornerY = ops[loopMoveOffset + 5]!;
      ops[loopMoveOffset + 1] = cornerX;
      ops[loopMoveOffset + 2] = cornerY;
      ops.copyWithin(loopMoveOffset + 3, loopMoveOffset + 6, opsOffset);
      opsOffset -= 3;
      ops[opsOffset] = 1;
      ops[opsOffset + 1] = cornerX;
      ops[opsOffset + 2] = cornerY;
      opsOffset += 3;
      return;
    }

    ops[opsOffset] = 1;
    ops[opsOffset + 1] = vertX[curSlot]!;
    ops[opsOffset + 2] = vertY[curSlot]!;
    opsOffset += 3;
  };

  // Traverse viewport-clipped open chains from their true start vertices first,
  // then close all remaining Eulerian contour loops.
  for (let e = 0; e < count; e += 1) {
    if (!used[e]) {
      const u = edgeU[e]!;
      if ((vertOut[u] ?? 0) > (vertIn[u] ?? 0)) {
        traceContour(e);
      }
    }
  }

  for (let e = 0; e < count; e += 1) {
    if (!used[e]) {
      traceContour(e);
    }
  }

  return ops.slice(0, opsOffset);
}

function emitContourOpsToPath(
  path: Path2D,
  ops: Int32Array,
  panX: number,
  panY: number,
  zoomX: number,
  zoomY: number,
): void {
  for (let index = 0; index < ops.length; index += 3) {
    const sx = panX + ops[index + 1]! * zoomX;
    const sy = panY + ops[index + 2]! * zoomY;
    if (ops[index] === 0) {
      path.moveTo(sx, sy);
    } else {
      path.lineTo(sx, sy);
    }
  }
}

// ── 4. Boundary Builders ─────────────────────────────────────────────────────

export function advanceSelectionBoundary(
  boundary: SelectionBoundary,
  budgetMs = BOUNDARY_SLICE_BUDGET_MS,
  now: () => number = () => performance.now(),
): boolean {
  if (boundary.kind !== 'animated-raster' || boundary.state.complete) {
    return false;
  }

  const state = boundary.state;
  const start = now();
  let summary = state.selection ? getSelectionBlockSummary(state.selection) : null;

  if (!summary && state.summaryBuilder) {
    summary = advanceSelectionBlockSummaryBuilder(state.summaryBuilder, budgetMs, now);
    if (!summary) {
      return false;
    }
    state.summaryBuilder = null;
  }

  const remainingMs = Math.max(1, budgetMs - (now() - start));
  const nextRow = buildBlockAcceleratedScreenCoverage({
    coverage: state.coverage,
    width: state.width,
    screenMinX: state.screenMinX,
    screenMaxX: state.screenMaxX,
    rowStart: state.nextExactRow,
    rowEnd: state.screenMaxY,
    rasterScale: state.rasterScale,
    rasterScaleX: state.rasterScaleX,
    rasterScaleY: state.rasterScaleY,
    panX: state.panX,
    panY: state.panY,
    zoomX: state.zoomX,
    zoomY: state.zoomY,
    sourceWidth: state.sourceWidth,
    sourceHeight: state.sourceHeight,
    sourceData: state.sourceData,
    summary,
    budgetMs: remainingMs,
    now,
  });

  const prevNextRow = state.nextExactRow;
  state.nextExactRow = nextRow;
  if (nextRow > state.screenMaxY) {
    state.complete = true;
  }
  // Only rows [prevNextRow..nextRow-1] changed; their edges (and the one-row
  // halo above and below) are re-extracted. Unrefined rows keep their coarse
  // coverage and previously extracted edges.
  if (nextRow > prevNextRow) {
    rebuildAnimatedRasterEdgesBand(state, prevNextRow - 1, nextRow);
  }
  return true;
}

/**
 * Hands a superseded outline's canvas and pixel buffers to the next pan or zoom frame instead of
 * allocating several megabytes again. The donor is retired (complete, no edges, empty dirty rect)
 * so a caller still holding it can neither advance it nor repaint the new frame's pixels from it.
 * Returns null when the raster size differs, leaving the donor untouched.
 */
function takeAnimatedRasterBuffers(
  donor: AnimatedSelectionRasterState,
  width: number,
  height: number,
): Pick<AnimatedSelectionRasterState, 'canvas' | 'context' | 'coverage' | 'imageData'> | null {
  if (
    donor.width !== width
    || donor.height !== height
    || donor.coverage.length !== width * height
    || donor.imageData.data.length !== width * height * 4
  ) {
    return null;
  }
  // Only the donor's current edge pixels are non-zero in its ImageData, so zeroing them leaves it blank.
  clearPreviousEdgesInImageData(donor);
  donor.coverage.fill(0);
  donor.context.clearRect(0, 0, width, height);
  donor.edgeIndices = new Uint32Array(0);
  donor.edgePhase = new Uint8Array(0);
  donor.dirtyMinX = 0;
  donor.dirtyMinY = 0;
  donor.dirtyMaxX = -1;
  donor.dirtyMaxY = -1;
  donor.summaryBuilder = null;
  donor.complete = true;
  return { canvas: donor.canvas, context: donor.context, coverage: donor.coverage, imageData: donor.imageData };
}

function createAnimatedRasterBoundary(options: {
  readonly selection: Selection | null;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly sourceData: Float32Array;
  readonly sourceBounds: SelectionBounds;
  readonly zoomX: number;
  readonly zoomY: number;
  readonly panX: number;
  readonly panY: number;
  readonly canvasSize: SelectionCanvasSize;
  readonly appearance: 'committed' | 'preview';
  readonly budgetMs?: number;
  readonly now?: () => number;
  /** A superseded outline of the same plane and look whose buffers this build may take over. */
  readonly donor?: AnimatedSelectionRasterState | null;
}): SelectionBoundary {
  const drawWidth = Math.max(1, options.canvasSize.width);
  const drawHeight = Math.max(1, options.canvasSize.height);
  const dpr = options.canvasSize.dpr && options.canvasSize.dpr > 0 ? options.canvasSize.dpr : 1;
  const targetScale = Math.min(
    dpr,
    Math.sqrt(MAX_SELECTION_BOUNDARY_RASTER_PIXELS / (drawWidth * drawHeight)),
  );
  const width = Math.max(1, Math.round(drawWidth * targetScale));
  const height = Math.max(1, Math.round(drawHeight * targetScale));
  const rasterScaleX = width / drawWidth;
  const rasterScaleY = height / drawHeight;
  const rasterScale = (rasterScaleX + rasterScaleY) * 0.5;

  const boundsLeft = (options.panX + options.sourceBounds.x * options.zoomX) * rasterScaleX;
  const boundsRight = (options.panX + (options.sourceBounds.x + options.sourceBounds.w) * options.zoomX) * rasterScaleX;
  const boundsTop = (options.panY + options.sourceBounds.y * options.zoomY) * rasterScaleY;
  const boundsBottom = (options.panY + (options.sourceBounds.y + options.sourceBounds.h) * options.zoomY) * rasterScaleY;

  const screenMinX = Math.max(0, Math.floor(boundsLeft) - 1);
  const screenMaxX = Math.min(width - 1, Math.ceil(boundsRight) + 1);
  const screenMinY = Math.max(0, Math.floor(boundsTop) - 1);
  const screenMaxY = Math.min(height - 1, Math.ceil(boundsBottom) + 1);

  if (screenMaxX < screenMinX || screenMaxY < screenMinY) {
    return { kind: 'path', path: createPath2D() };
  }

  const buffers = options.donor ? takeAnimatedRasterBuffers(options.donor, width, height) : null;
  let raster = buffers?.canvas;
  let rasterContext = buffers?.context;
  if (!raster || !rasterContext) {
    raster = globalThis.document?.createElement('canvas');
    if (!raster) {
      return { kind: 'path', path: createPath2D() };
    }
    raster.width = width;
    raster.height = height;
    rasterContext = raster.getContext('2d') ?? undefined;
    if (!rasterContext) {
      return { kind: 'path', path: createPath2D() };
    }
  }

  const now = options.now ?? (() => performance.now());
  const budgetMs = options.budgetMs ?? BOUNDARY_INITIAL_BUDGET_MS;
  const start = now();
  const coverage = buffers?.coverage ?? new Uint8Array(width * height);
  const imageData = buffers?.imageData ?? rasterContext.createImageData(width, height);

  let summary = options.selection ? getSelectionBlockSummary(options.selection) : null;
  let summaryBuilder: IncrementalSelectionBlockSummaryBuilder | null = null;

  if (!summary && options.selection) {
    summaryBuilder = getOrCreateSelectionBlockSummaryBuilder(options.selection);
    summary = advanceSelectionBlockSummaryBuilder(summaryBuilder, budgetMs * 0.65, now);
    if (summary) {
      summaryBuilder = null;
    }
  }

  const state: AnimatedSelectionRasterState = {
    appearance: options.appearance,
    canvas: raster,
    context: rasterContext,
    drawHeight,
    drawWidth,
    rasterScale,
    rasterScaleX,
    rasterScaleY,
    width,
    height,
    screenMinX,
    screenMaxX,
    screenMinY,
    screenMaxY,
    sourceWidth: options.sourceWidth,
    sourceHeight: options.sourceHeight,
    sourceData: options.sourceData,
    zoomX: options.zoomX,
    zoomY: options.zoomY,
    panX: options.panX,
    panY: options.panY,
    selection: options.selection,
    coverage,
    borderHalos: buildScreenCoverageBorderHalos({
      width,
      height,
      screenMinX,
      screenMaxX,
      screenMinY,
      screenMaxY,
      rasterScaleX,
      rasterScaleY,
      panX: options.panX,
      panY: options.panY,
      zoomX: options.zoomX,
      zoomY: options.zoomY,
      sourceWidth: options.sourceWidth,
      sourceHeight: options.sourceHeight,
      sourceData: options.sourceData,
    }),
    imageData,
    edgeIndices: new Uint32Array(0),
    edgePhase: new Uint8Array(0),
    dirtyMinX: 0,
    dirtyMinY: 0,
    dirtyMaxX: -1,
    dirtyMaxY: -1,
    paintedStep: -1,
    paintedInk: '',
    summaryBuilder,
    nextExactRow: screenMinY,
    complete: false,
  };

  if (summaryBuilder) {
    // Provide an immediate frame-1 outline from 1 sample per screen cell while
    // the 8×8 summary finishes across subsequent rAF slices.
    buildCoarseCenterScreenCoverage(
      coverage,
      width,
      screenMinX,
      screenMaxX,
      screenMinY,
      screenMaxY,
      rasterScaleX,
      rasterScaleY,
      options.panX,
      options.panY,
      options.zoomX,
      options.zoomY,
      options.sourceWidth,
      options.sourceHeight,
      options.sourceData,
    );
    rebuildAnimatedRasterEdges(state, screenMaxY);
    return { kind: 'animated-raster', state };
  }

  const remainingMs = Math.max(1, budgetMs - (now() - start));
  const nextRow = buildBlockAcceleratedScreenCoverage({
    coverage,
    width,
    screenMinX,
    screenMaxX,
    rowStart: screenMinY,
    rowEnd: screenMaxY,
    rasterScale,
    rasterScaleX,
    rasterScaleY,
    panX: options.panX,
    panY: options.panY,
    zoomX: options.zoomX,
    zoomY: options.zoomY,
    sourceWidth: options.sourceWidth,
    sourceHeight: options.sourceHeight,
    sourceData: options.sourceData,
    summary,
    budgetMs: remainingMs,
    now,
  });

  state.nextExactRow = nextRow;
  if (nextRow > screenMaxY) {
    state.complete = true;
  } else {
    // Fill any rows deferred past the slice budget with coarse center samples
    // so the full contour remains intact on every zoom frame.
    buildCoarseCenterScreenCoverage(
      coverage,
      width,
      screenMinX,
      screenMaxX,
      nextRow,
      screenMaxY,
      rasterScaleX,
      rasterScaleY,
      options.panX,
      options.panY,
      options.zoomX,
      options.zoomY,
      options.sourceWidth,
      options.sourceHeight,
      options.sourceData,
    );
  }
  rebuildAnimatedRasterEdges(state, screenMaxY);

  return { kind: 'animated-raster', state };
}

function reducedGridSelectionBoundary(
  selection: Selection,
  grid: ReducedSelectionPreviewGrid,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: SelectionCanvasSize,
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  const path = createPath2D();
  const bounds = grid.bounds;
  if (!bounds || grid.gridWidth <= 0 || grid.gridHeight <= 0) {
    return { kind: 'path', path };
  }

  const zoomX = viewport.zoom * (selection.width / grid.gridWidth);
  const zoomY = viewport.zoom * (selection.height / grid.gridHeight);
  const minX = Math.max(0, bounds.x - 1);
  const minY = Math.max(0, bounds.y - 1);
  const maxX = Math.min(grid.gridWidth - 1, bounds.x + bounds.w - 1);
  const maxY = Math.min(grid.gridHeight - 1, bounds.y + bounds.h - 1);
  const data = grid.data;
  const width = grid.gridWidth;
  const height = grid.gridHeight;
  const collector = createDirectedEdgeCollector(MAX_REDUCED_PREVIEW_BOUNDARY_SEGMENTS);

  for (let y = minY; y <= maxY; y += 1) {
    const row = y * width;
    const nextRow = (y + 1) * width;
    const hasDownRow = y + 1 < height;

    for (let x = minX; x <= maxX; x += 1) {
      const value = (data[row + x] ?? 0) >= 0.5;
      const right = x + 1 < width ? (data[row + x + 1] ?? 0) >= 0.5 : false;
      const down = hasDownRow ? (data[nextRow + x] ?? 0) >= 0.5 : false;

      if (!collectCellBoundaryEdges(collector, x, y, value, right, down)) {
        return createAnimatedRasterBoundary({
          selection: null,
          sourceWidth: width,
          sourceHeight: height,
          sourceData: data,
          sourceBounds: bounds,
          zoomX,
          zoomY,
          panX: viewport.panX,
          panY: viewport.panY,
          canvasSize,
          appearance,
        });
      }
    }
  }

  const ops = chainDirectedEdgesToOps(collector);
  emitContourOpsToPath(path, ops, viewport.panX, viewport.panY, zoomX, zoomY);
  return { kind: 'path', path };
}

function zoomedLargeSelectionPathBoundary(
  selection: Selection,
  bounds: SelectionBounds,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: SelectionCanvasSize,
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  const path = createPath2D();
  const visMinX = Math.max(0, bounds.x - 1, Math.floor(-viewport.panX / viewport.zoom) - 1);
  const visMinY = Math.max(0, bounds.y - 1, Math.floor(-viewport.panY / viewport.zoom) - 1);
  const visMaxX = Math.min(
    selection.width - 1,
    bounds.x + bounds.w - 1,
    Math.ceil((canvasSize.width - viewport.panX) / viewport.zoom) + 1,
  );
  const visMaxY = Math.min(
    selection.height - 1,
    bounds.y + bounds.h - 1,
    Math.ceil((canvasSize.height - viewport.panY) / viewport.zoom) + 1,
  );

  if (visMaxX < visMinX || visMaxY < visMinY) {
    return { kind: 'path', path };
  }

  const summary = getSelectionBlockSummary(selection);
  const data = selection.data;
  const width = selection.width;
  const height = selection.height;
  const zoom = viewport.zoom;
  const collector = createDirectedEdgeCollector(MAX_SELECTION_BOUNDARY_SEGMENTS);

  if (summary) {
    const bx0 = visMinX >> 3;
    const bx1 = visMaxX >> 3;
    const by0 = visMinY >> 3;
    const by1 = visMaxY >> 3;
    const cols = summary.cols;
    const rows = summary.rows;
    const states = summary.states;

    for (let by = by0; by <= by1; by += 1) {
      const blockRow = by * cols;
      const y0 = Math.max(visMinY, by * SELECTION_BLOCK_SIZE);
      const y1 = Math.min(visMaxY, (by + 1) * SELECTION_BLOCK_SIZE - 1);

      for (let bx = bx0; bx <= bx1; bx += 1) {
        const state = states[blockRow + bx]!;
        if (state === SELECTION_BLOCK_OUTSIDE) {
          const rightOutside = bx + 1 >= cols || states[blockRow + bx + 1] === SELECTION_BLOCK_OUTSIDE;
          const downOutside = by + 1 >= rows || states[(by + 1) * cols + bx] === SELECTION_BLOCK_OUTSIDE;
          if (rightOutside && downOutside) {
            continue;
          }
        } else if (
          state === SELECTION_BLOCK_INSIDE
          && bx > 0
          && by > 0
          && (bx + 1) * SELECTION_BLOCK_SIZE < width
          && (by + 1) * SELECTION_BLOCK_SIZE < height
          && states[blockRow + bx + 1] === SELECTION_BLOCK_INSIDE
          && states[(by + 1) * cols + bx] === SELECTION_BLOCK_INSIDE
        ) {
          continue;
        }

        const x0 = Math.max(visMinX, bx * SELECTION_BLOCK_SIZE);
        const x1 = Math.min(visMaxX, (bx + 1) * SELECTION_BLOCK_SIZE - 1);

        for (let y = y0; y <= y1; y += 1) {
          const row = y * width;
          const nextRow = (y + 1) * width;
          const hasDownRow = y + 1 < height;

          for (let x = x0; x <= x1; x += 1) {
            const value = (data[row + x] ?? 0) >= 0.5;
            const right = x + 1 < width ? (data[row + x + 1] ?? 0) >= 0.5 : false;
            const down = hasDownRow ? (data[nextRow + x] ?? 0) >= 0.5 : false;

            if (!collectCellBoundaryEdges(collector, x, y, value, right, down)) {
              return createAnimatedRasterBoundary({
                selection,
                sourceWidth: width,
                sourceHeight: height,
                sourceData: data,
                sourceBounds: bounds,
                zoomX: zoom,
                zoomY: zoom,
                panX: viewport.panX,
                panY: viewport.panY,
                canvasSize,
                appearance,
              });
            }
          }
        }
      }
    }

    const ops = chainDirectedEdgesToOps(collector);
    emitContourOpsToPath(path, ops, viewport.panX, viewport.panY, zoom, zoom);
    return { kind: 'path', path };
  }

  for (let y = visMinY; y <= visMaxY; y += 1) {
    const row = y * width;
    const nextRow = (y + 1) * width;
    const hasDownRow = y + 1 < height;

    for (let x = visMinX; x <= visMaxX; x += 1) {
      const value = (data[row + x] ?? 0) >= 0.5;
      const right = x + 1 < width ? (data[row + x + 1] ?? 0) >= 0.5 : false;
      const down = hasDownRow ? (data[nextRow + x] ?? 0) >= 0.5 : false;

      if (!collectCellBoundaryEdges(collector, x, y, value, right, down)) {
        return createAnimatedRasterBoundary({
          selection,
          sourceWidth: width,
          sourceHeight: height,
          sourceData: data,
          sourceBounds: bounds,
          zoomX: zoom,
          zoomY: zoom,
          panX: viewport.panX,
          panY: viewport.panY,
          canvasSize,
          appearance,
        });
      }
    }
  }

  const ops = chainDirectedEdgesToOps(collector);
  emitContourOpsToPath(path, ops, viewport.panX, viewport.panY, zoom, zoom);
  return { kind: 'path', path };
}

function rasterSelectionBoundary(
  selection: Selection,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: SelectionCanvasSize,
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  const drawWidth = Math.max(1, canvasSize.width);
  const drawHeight = Math.max(1, canvasSize.height);
  const dpr = canvasSize.dpr && canvasSize.dpr > 0 ? canvasSize.dpr : 1;
  const targetScale = Math.min(
    dpr,
    Math.sqrt(MAX_SELECTION_BOUNDARY_RASTER_PIXELS / (drawWidth * drawHeight)),
  );
  const width = Math.max(1, Math.round(drawWidth * targetScale));
  const height = Math.max(1, Math.round(drawHeight * targetScale));
  const rasterScaleX = width / drawWidth;
  const rasterScaleY = height / drawHeight;
  const coverage = new Uint8Array(width * height);

  // Collapse the exact mask only to the visible overlay resolution. At zooms
  // below 100%, a raster pixel represents a document-pixel range and stays on
  // when any selected source pixel contributes, so sparse/non-contiguous masks
  // are not replaced by a misleading bounding rectangle.
  for (let y = 0; y < height; y += 1) {
    const screenTop = y / rasterScaleY;
    const screenBottom = (y + 1) / rasterScaleY;
    const minY = Math.max(0, Math.floor((screenTop - viewport.panY) / viewport.zoom));
    const maxY = Math.min(selection.height - 1, Math.ceil((screenBottom - viewport.panY) / viewport.zoom) - 1);
    if (maxY < minY) continue;

    for (let x = 0; x < width; x += 1) {
      const screenLeft = x / rasterScaleX;
      const screenRight = (x + 1) / rasterScaleX;
      const minX = Math.max(0, Math.floor((screenLeft - viewport.panX) / viewport.zoom));
      const maxX = Math.min(selection.width - 1, Math.ceil((screenRight - viewport.panX) / viewport.zoom) - 1);
      if (maxX < minX) continue;

      let selected = false;
      for (let sourceY = minY; sourceY <= maxY && !selected; sourceY += 1) {
        const row = sourceY * selection.width;
        for (let sourceX = minX; sourceX <= maxX; sourceX += 1) {
          if ((selection.data[row + sourceX] ?? 0) >= 0.5) {
            selected = true;
            break;
          }
        }
      }
      coverage[y * width + x] = selected ? 1 : 0;
    }
  }

  const raster = globalThis.document.createElement('canvas');
  raster.width = width;
  raster.height = height;
  const rasterContext = raster.getContext('2d');
  if (!rasterContext) {
    return { kind: 'path', path: new Path2D() };
  }

  const halos = buildScreenCoverageBorderHalos({
    width,
    height,
    screenMinX: 0,
    screenMaxX: width - 1,
    screenMinY: 0,
    screenMaxY: height - 1,
    rasterScaleX,
    rasterScaleY,
    panX: viewport.panX,
    panY: viewport.panY,
    zoomX: viewport.zoom,
    zoomY: viewport.zoom,
    sourceWidth: selection.width,
    sourceHeight: selection.height,
    sourceData: selection.data,
  });
  const image = rasterContext.createImageData(width, height);
  const previewOn = appearance === 'preview' ? inkChannels(DEFAULT_CANVAS_INK) : null;
  const previewCasing = [14, 14, 16] as const;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!coverage[index]) continue;

      const left = x > 0 ? coverage[index - 1] !== 0 : halos.left[y] === 1;
      const right = x + 1 < width ? coverage[index + 1] !== 0 : halos.right[y] === 1;
      const up = y > 0 ? coverage[index - width] !== 0 : halos.top[x] === 1;
      const down = y + 1 < height ? coverage[index + width] !== 0 : halos.bottom[x] === 1;
      if (left && right && up && down) continue;

      const pixel = index * 4;
      if (appearance === 'preview') {
        const inked = boundaryTangentPhase(x, y, left, right, up, down) >= PREVIEW_DASH[1];
        const [red, green, blue] = inked ? previewOn! : previewCasing;
        image.data[pixel] = red;
        image.data[pixel + 1] = green;
        image.data[pixel + 2] = blue;
        image.data[pixel + 3] = Math.round(255 * (inked ? PREVIEW_INK_ALPHA : PREVIEW_CASING_ALPHA));
      } else {
        const light = boundaryTangentPhase(x, y, left, right, up, down) < 4;
        image.data[pixel] = light ? 255 : 0;
        image.data[pixel + 1] = light ? 255 : 0;
        image.data[pixel + 2] = light ? 255 : 0;
        image.data[pixel + 3] = light ? 242 : 230;
      }
    }
  }
  rasterContext.putImageData(image, 0, 0);

  return { canvas: raster, drawHeight, drawWidth, kind: 'raster' };
}

// ── 5. Selection Boundary and Marching Ants ──────────────────────────────────

// Document-space contour operations cached per immutable Selection so pan and zoom
// project chained contour vertices instead of rescanning every mask pixel.
// Each vertex entry occupies 3 Int32 slots: [op, x, y] where op 0 is moveTo and op 1 is lineTo.
const selectionEdgeSegmentsCache = new WeakMap<Selection, Int32Array | 'exceeds-segment-budget'>();

function extractSelectionEdgeSegments(selection: Selection): Int32Array | 'exceeds-segment-budget' {
  const cached = selectionEdgeSegmentsCache.get(selection);
  if (cached !== undefined) {
    return cached;
  }

  const bounds = selection.bounds;
  if (!bounds) {
    const empty = new Int32Array(0);
    selectionEdgeSegmentsCache.set(selection, empty);
    return empty;
  }

  const minX = Math.max(0, bounds.x - 1);
  const minY = Math.max(0, bounds.y - 1);
  const maxX = Math.min(selection.width - 1, bounds.x + bounds.w - 1);
  const maxY = Math.min(selection.height - 1, bounds.y + bounds.h - 1);
  const collector = createDirectedEdgeCollector(MAX_SELECTION_BOUNDARY_SEGMENTS);
  const summary = getSelectionBlockSummary(selection);
  const width = selection.width;
  const height = selection.height;
  const data = selection.data;

  if (summary) {
    const bx0 = minX >> 3;
    const bx1 = maxX >> 3;
    const by0 = minY >> 3;
    const by1 = maxY >> 3;
    const cols = summary.cols;
    const rows = summary.rows;
    const states = summary.states;

    for (let by = by0; by <= by1; by += 1) {
      const blockRow = by * cols;
      const y0 = Math.max(minY, by * SELECTION_BLOCK_SIZE);
      const y1 = Math.min(maxY, (by + 1) * SELECTION_BLOCK_SIZE - 1);

      for (let bx = bx0; bx <= bx1; bx += 1) {
        const state = states[blockRow + bx]!;
        if (state === SELECTION_BLOCK_OUTSIDE) {
          const rightOutside = bx + 1 >= cols || states[blockRow + bx + 1] === SELECTION_BLOCK_OUTSIDE;
          const downOutside = by + 1 >= rows || states[(by + 1) * cols + bx] === SELECTION_BLOCK_OUTSIDE;
          if (rightOutside && downOutside) {
            continue;
          }
        } else if (
          state === SELECTION_BLOCK_INSIDE
          && bx > 0
          && by > 0
          && (bx + 1) * SELECTION_BLOCK_SIZE < width
          && (by + 1) * SELECTION_BLOCK_SIZE < height
          && states[blockRow + bx + 1] === SELECTION_BLOCK_INSIDE
          && states[(by + 1) * cols + bx] === SELECTION_BLOCK_INSIDE
        ) {
          continue;
        }

        const x0 = Math.max(minX, bx * SELECTION_BLOCK_SIZE);
        const x1 = Math.min(maxX, (bx + 1) * SELECTION_BLOCK_SIZE - 1);

        for (let y = y0; y <= y1; y += 1) {
          const rowOffset = y * width;
          const nextRowOffset = (y + 1) * width;
          const hasDownRow = y + 1 < height;
          for (let x = x0; x <= x1; x += 1) {
            const value = (data[rowOffset + x] ?? 0) >= 0.5;
            const right = x + 1 < width ? (data[rowOffset + x + 1] ?? 0) >= 0.5 : false;
            const down = hasDownRow ? (data[nextRowOffset + x] ?? 0) >= 0.5 : false;
            if (!collectCellBoundaryEdges(collector, x, y, value, right, down)) {
              selectionEdgeSegmentsCache.set(selection, 'exceeds-segment-budget');
              return 'exceeds-segment-budget';
            }
          }
        }
      }
    }
  } else {
    for (let y = minY; y <= maxY; y += 1) {
      const rowOffset = y * width;
      const nextRowOffset = (y + 1) * width;
      const hasDownRow = y + 1 < height;
      for (let x = minX; x <= maxX; x += 1) {
        const value = (data[rowOffset + x] ?? 0) >= 0.5;
        const right = x + 1 < width ? (data[rowOffset + x + 1] ?? 0) >= 0.5 : false;
        const down = hasDownRow ? (data[nextRowOffset + x] ?? 0) >= 0.5 : false;
        if (!collectCellBoundaryEdges(collector, x, y, value, right, down)) {
          selectionEdgeSegmentsCache.set(selection, 'exceeds-segment-budget');
          return 'exceeds-segment-budget';
        }
      }
    }
  }

  const packed = chainDirectedEdgesToOps(collector);
  selectionEdgeSegmentsCache.set(selection, packed);
  return packed;
}

/**
 * Extracts the selection edge once per mask and projects it into screen space
 * on pan/zoom without rescanning mask pixels. Pathological pixel-noise masks
 * switch after a fixed segment budget to a faithful, visible-resolution raster
 * boundary so a hover preview cannot create an unbounded Path2D or
 * misrepresent the mask as its bounds.
 */
const selectionBoundaryCache: { plane: WeakRef<Float32Array>; key: string; boundary: SelectionBoundary }[] = [];

export function selectionBoundary(
  selection: Selection,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: SelectionCanvasSize,
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  // A reduced preview grid is attached per Selection object, not per coverage
  // plane, so it is resolved before the plane-keyed reuse below.
  const reducedGrid = getReducedSelectionPreviewGrid(selection);
  if (reducedGrid) {
    return reducedGridSelectionBoundary(selection, reducedGrid, viewport, canvasSize, appearance);
  }

  const b = selection.bounds;
  const key = [selection.width, selection.height, b?.x, b?.y, b?.w, b?.h,
    viewport.zoom, viewport.panX, viewport.panY, canvasSize.width, canvasSize.height, canvasSize.dpr ?? 1, appearance].join(':');
  const index = selectionBoundaryCache.findIndex(entry => entry.plane.deref() === selection.data && entry.key === key);
  if (index >= 0) {
    const [entry] = selectionBoundaryCache.splice(index, 1);
    selectionBoundaryCache.unshift(entry!);
    return entry!.boundary;
  }
  // The most recent zoomed-out outline of this plane and look lends its buffers to the new view.
  const donorIndex = selectionBoundaryCache.findIndex(entry => entry.plane.deref() === selection.data
    && entry.boundary.kind === 'animated-raster' && entry.boundary.state.appearance === appearance);
  const donorEntry = donorIndex >= 0 ? selectionBoundaryCache[donorIndex]! : null;
  const donor = donorEntry?.boundary.kind === 'animated-raster' ? donorEntry.boundary.state : null;
  const boundary = buildSelectionBoundary(selection, viewport, canvasSize, appearance, donor);
  if (donor && boundary.kind === 'animated-raster' && boundary.state.canvas === donor.canvas) {
    // The donor's buffers now belong to this view, so its entry may never be served again.
    selectionBoundaryCache.splice(selectionBoundaryCache.indexOf(donorEntry!), 1);
  }
  // Selection planes are immutable. Four recent views reuse their edges without retaining photo-sized masks.
  selectionBoundaryCache.unshift({ plane: new WeakRef(selection.data), key, boundary });
  if (selectionBoundaryCache.length > 4) selectionBoundaryCache.pop();
  return boundary;
}

function buildSelectionBoundary(
  selection: Selection,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: SelectionCanvasSize,
  appearance: 'committed' | 'preview',
  donor: AnimatedSelectionRasterState | null,
): SelectionBoundary {
  const path = createPath2D();
  const bounds = selection.bounds;
  if (!bounds) {
    return { kind: 'path', path };
  }

  // Multi-megapixel selections never take the per-pixel edge scan: zoomed-in
  // views extract only the visible window and zoomed-out views build an
  // incremental raster boundary that the render loop advances in slices.
  if (
    bounds.w * bounds.h > LARGE_SELECTION_AREA_THRESHOLD
    && canvasSize.width > 0
    && canvasSize.height > 0
    && viewport.zoom > 0
  ) {
    if (viewport.zoom >= 1) {
      return zoomedLargeSelectionPathBoundary(selection, bounds, viewport, canvasSize, appearance);
    }
    return createAnimatedRasterBoundary({
      selection,
      sourceWidth: selection.width,
      sourceHeight: selection.height,
      sourceData: selection.data,
      sourceBounds: bounds,
      zoomX: viewport.zoom,
      zoomY: viewport.zoom,
      panX: viewport.panX,
      panY: viewport.panY,
      canvasSize,
      appearance,
      donor,
    });
  }

  const extracted = extractSelectionEdgeSegments(selection);
  if (extracted === 'exceeds-segment-budget') {
    return rasterSelectionBoundary(selection, viewport, canvasSize, appearance);
  }

  emitContourOpsToPath(path, extracted, viewport.panX, viewport.panY, viewport.zoom, viewport.zoom);
  return { kind: 'path', path };
}

/** The preview outline: longer in ink than in casing, so it reads as coloured where the committed one is black and white. */
const PREVIEW_DASH = [5, 3] as const;
const PREVIEW_INK_ALPHA = 0.95;
const PREVIEW_CASING_ALPHA = 0.7;

const ARRIVAL_PULSE = 'selection-arrived';
const ARRIVAL_BLURS = [10, 4, 2] as const;
/** A raster outline is one device pixel wide, so its light needs more passes to match a stroked path's. */
const ARRIVAL_RASTER_BLURS = [10, 10, 4, 4, 2, 2] as const;
/**
 * Selections that have had their glow. By plane, which a pan, a zoom, a rebuilt outline, a tab change and Undo all
 * keep, and a new or replaced selection never does. A brush that is still growing one draws a preview, not this.
 */
const arrivedPlanes = new WeakSet<Float32Array>();
/** An arrow key steps the selection by 1 or 10 px. The eye is already on it, and a held key would flicker. */
const NUDGE_REACH = 10;
let lastArrived: SelectionBounds | null = null;

function onlyNudged(from: SelectionBounds | null, to: SelectionBounds): boolean {
  return from !== null && from.w === to.w && from.h === to.h
    && (from.x !== to.x || from.y !== to.y)
    && Math.abs(from.x - to.x) <= NUDGE_REACH && Math.abs(from.y - to.y) <= NUDGE_REACH;
}

export function drawMarchingAnts(
  context: CanvasRenderingContext2D,
  boundary: SelectionBoundary,
  phase: number,
  appearance: 'committed' | 'preview' = 'committed',
  ink: CanvasInk = DEFAULT_CANVAS_INK,
): void {
  let glow = 0;
  if (appearance === 'committed') {
    const selection = useEditorStore.getState().document?.selection;
    if (selection?.bounds && !arrivedPlanes.has(selection.data)) {
      arrivedPlanes.add(selection.data);
      if (!onlyNudged(lastArrived, selection.bounds)) overlayPulse(ARRIVAL_PULSE);
      lastArrived = selection.bounds;
    }
    glow = overlayPulseLevel(ARRIVAL_PULSE);
  }
  /** Light round whatever `draw` paints. A shadow, because it lights a path and a finished raster alike. */
  const lit = (blurs: readonly number[], draw: () => void) => {
    if (glow <= 0) return;
    const { ink: light } = readCanvasInk();
    const dpr = context.getTransform().a;
    context.save();
    context.shadowColor = inkAlpha(light, glow);
    for (const blur of blurs) {
      context.shadowBlur = blur * dpr;
      draw();
    }
    context.restore();
  };

  if (boundary.kind === 'animated-raster') {
    paintAnimatedRasterPhase(boundary.state, phase, ink);
    lit(ARRIVAL_RASTER_BLURS, () => context.drawImage(boundary.state.canvas, 0, 0, boundary.state.drawWidth, boundary.state.drawHeight));
    context.save();
    context.imageSmoothingEnabled = false;
    context.drawImage(boundary.state.canvas, 0, 0, boundary.state.drawWidth, boundary.state.drawHeight);
    context.restore();
    return;
  }

  if (boundary.kind === 'raster') {
    lit(ARRIVAL_RASTER_BLURS, () => context.drawImage(boundary.canvas, 0, 0, boundary.drawWidth, boundary.drawHeight));
    context.save();
    context.imageSmoothingEnabled = false;
    context.drawImage(boundary.canvas, 0, 0, boundary.drawWidth, boundary.drawHeight);
    context.restore();
    return;
  }

  lit(ARRIVAL_BLURS, () => {
    context.setLineDash([]);
    context.lineWidth = 1.5;
    context.strokeStyle = inkAlpha(readCanvasInk().ink, glow);
    context.stroke(boundary.path);
  });

  const drawSegments = (strokeStyle: string, offset: number, dash: readonly [number, number]) => {
    context.save();
    // The contour runs along pixel edges; half a pixel in, a 1 px dash fills one row instead of greying two.
    context.translate(0.5, 0.5);
    context.strokeStyle = strokeStyle;
    context.lineWidth = 1;
    context.setLineDash([...dash]);
    context.lineDashOffset = -phase + offset;
    context.stroke(boundary.path);
    context.restore();
  };

  if (appearance === 'preview') {
    // Ink and casing meet end to end, as the committed outline's black and white do.
    drawSegments(inkCasing(ink, PREVIEW_CASING_ALPHA), 0, [PREVIEW_DASH[1], PREVIEW_DASH[0]]);
    drawSegments(inkAlpha(ink.ink, PREVIEW_INK_ALPHA), PREVIEW_DASH[0], PREVIEW_DASH);
  } else {
    drawSegments('rgba(0,0,0,0.9)', 0, [4, 4]);
    drawSegments('rgba(255,255,255,0.95)', 4, [4, 4]);
  }
}
