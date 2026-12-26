/**
 * How light the area round a pixel is, for Shadows-Highlights nodes that carry `stopsAtEdges: 1` (docs/adr/2125-shadows-highlights-goes-by-an-area-that-stops-at-strong.md).
 *
 * A plain blur takes a bright window's light into the dark wall beside it: the wall counts as light, is not lifted, and a
 * dark cloud stays round the window. Here a pixel's area is only what is about as light as its own surroundings:
 * 1. The photo is averaged over small blocks, and every block is put on the levels of lightness near its own: a coarse
 *    grid per level (a bilateral grid, Chen, Paris and Durand 2007, read at fixed levels as in Yang, Tan and Ahuja 2009).
 * 2. Each level is blurred by the node's radius.
 * 3. A pixel reads the two levels nearest to the lightness of its close surroundings. That is a small guided filter (He,
 *    Sun and Tang 2010) rather than the pixel's own lightness, so texture reads one level whole and keeps its contrast.
 * Where nothing near differs much in lightness, the result is that of the plain blur.
 *
 * Every size is a share of the radius, and the grid starts at the whole picture's top left corner, so a smaller draft, a
 * cropped window and the export draw the same picture. The rule itself is written twice, for the processor
 * (`areaLevels.ts`) and for the graphics card (`@/engine/shaders/ops/areaLightness`); both must change together, and
 * `shadowsHighlights.parity.browser.test.ts` compares them. This module stays import-free so workers can share it.
 */

/** Levels of lightness, evenly spaced from black to white. */
export const AREA_LEVELS = 8;
/** A block whose lightness (0..1) is this far from a level no longer counts for it: a lit window beside a dark wall. */
export const AREA_LIGHTNESS_REACH = 0.5;
/** What every block still counts for, so a pixel unlike anything near it gets the plain blur. */
export const AREA_LEAST_WEIGHT = 0.002;
/** Variance of lightness from which the close surroundings count as an edge rather than as texture. */
export const AREA_TEXTURE_VARIANCE = 0.03;
/** Blocks along one side of a grid cell. */
export const AREA_CELL_BLOCKS = 4;
/** Cells per radius: finer cells cost more and draw the same. */
const CELLS_PER_RADIUS = 6;
/** The close surroundings are this share of the radius. */
const SURROUNDINGS_SHARE = 0.25;
/** About the most cells of one level: 24 MP at the smallest radius then blurs about 2 million texels. */
const MOST_CELLS = 2 ** 18;

/** A part of a larger picture: where its left top corner lies, and how large the whole is. */
export interface AreaWindow { readonly x: number; readonly y: number; readonly fullWidth: number; readonly fullHeight: number }

export interface AreaGrid {
  /** Side of a block and of a cell, in pixels and seldom whole; a block's edges lie on the nearest pixel edges. */
  readonly block: number;
  readonly cell: number;
  readonly columns: number;
  readonly rows: number;
  /** The first cell, counted in the whole picture's grid, and this picture's left top corner in the whole picture. */
  readonly firstColumn: number;
  readonly firstRow: number;
  readonly x: number;
  readonly y: number;
  /** Blurs still to do on the grid, in cells: of the levels, and of the close surroundings. */
  readonly sigma: number;
  readonly nearSigma: number;
}

/** The grid for a blur of `sigma` pixels, or null where the radius is finer than the grid: there the plain blur serves. */
export function areaGrid(sigma: number, width: number, height: number, window: AreaWindow | null = null): AreaGrid | null {
  const { x, y, fullWidth, fullHeight } = window ?? { x: 0, y: 0, fullWidth: width, fullHeight: height };
  const cell = AREA_CELL_BLOCKS * Math.max(1, sigma / (CELLS_PER_RADIUS * AREA_CELL_BLOCKS), Math.sqrt(fullWidth * fullHeight / MOST_CELLS) / AREA_CELL_BLOCKS);
  // Averaging over a cell and reading between cells blur by this much on their own.
  const variance = sigma * sigma - (cell * cell - 1) / 4;
  if (variance <= 0) return null;
  const firstColumn = Math.floor(x / cell);
  const firstRow = Math.floor(y / cell);
  return {
    block: cell / AREA_CELL_BLOCKS, cell, firstColumn, firstRow, x, y,
    columns: Math.ceil((x + width) / cell) - firstColumn, rows: Math.ceil((y + height) / cell) - firstRow,
    sigma: Math.sqrt(variance) / cell, nearSigma: sigma * SURROUNDINGS_SHARE / cell,
  };
}

/** How far the grid's blur reaches, in pixels. */
export function areaReach(grid: AreaGrid): number {
  return Math.ceil((Math.ceil(grid.sigma * 3.25) + 2) * grid.cell);
}
