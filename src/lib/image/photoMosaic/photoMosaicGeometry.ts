/**
 * Tile grid geometry, cover-crop rectangle math, hex polygon helpers, and hit testing for Photo Mosaic.
 * All coordinates are pure math over normalized [0, 1] canvas space so screen preview, editor render,
 * 20,000 px streaming PNG, and A2/A1 PDF share the exact same tile layout.
 */

import type { MosaicPoint, MosaicTileCell, MosaicTileShape } from './photoMosaicTypes';

const SQRT3 = Math.sqrt(3);
const HEX_HEIGHT_OVER_WIDTH = 2 / SQRT3;

/** Tile width / height aspect ratio for each supported mosaic shape. */
export function tileShapeAspect(shape: MosaicTileShape): number {
  if (shape === '3:2') return 1.5;
  if (shape === 'hexagon') return 1 / HEX_HEIGHT_OVER_WIDTH; // ~0.866025 (pointy-top regular hexagon)
  return 1;
}

/**
 * Maps a desired tile count along the picture's longer edge into grid `columns` for `buildMosaicGrid`.
 * Keeps landscape and portrait photos at the same visual tile size and prevents tall strips from
 * exploding into tens of thousands of tiny tiles.
 */
export function columnsForLongEdge(
  targetWidth: number,
  targetHeight: number,
  longEdgeTiles: number,
  shape: MosaicTileShape,
): number {
  const safeW = Math.max(1, targetWidth);
  const safeH = Math.max(1, targetHeight);
  const desired = Math.max(6, Math.min(100, Math.round(longEdgeTiles)));
  if (safeW >= safeH) return desired;

  const aspect = safeW / safeH; // < 1 for tall/portrait pictures
  const rawCols = shape === 'hexagon'
    ? desired * (SQRT3 * 0.5) * aspect
    : (desired * aspect) / tileShapeAspect(shape);
  return Math.max(6, Math.min(desired, Math.round(rawCols)));
}

/**
 * Generates the complete tile grid covering `[0, 1] × [0, 1]` for the target canvas aspect ratio.
 * Pointy-top hexagons include boundary rows/columns so canvas borders stay completely filled when clipped.
 */
export function buildMosaicGrid(
  targetWidth: number,
  targetHeight: number,
  shape: MosaicTileShape,
  columns: number,
): { readonly cells: readonly MosaicTileCell[]; readonly columns: number; readonly rows: number } {
  const safeW = Math.max(1, targetWidth);
  const safeH = Math.max(1, targetHeight);
  const aspect = safeW / safeH;
  const cols = Math.max(6, Math.min(140, Math.round(columns)));

  if (shape === 'hexagon') {
    const hexW = 1 / cols;
    const hexH = (hexW * HEX_HEIGHT_OVER_WIDTH) * aspect;
    const rowDy = hexH * 0.75;
    const rows = Math.max(4, Math.ceil((1 + hexH * 0.5) / rowDy) + 1);
    const hw = hexW * 0.5;
    const hh = hexH * 0.5;
    const cells: MosaicTileCell[] = [];

    for (let row = 0; row < rows; row += 1) {
      const cy = row * rowDy + hh * 0.5;
      if (cy - hh > 1 + 1e-6) break;
      const offset = (row & 1) === 1 ? hw : 0;
      const startCol = offset > 0 ? -1 : 0;
      const endCol = cols;

      for (let col = startCol; col <= endCol; col += 1) {
        const cx = (col + 0.5) * hexW + offset;
        if (cx + hw < -1e-6 || cx - hw > 1 + 1e-6) continue;
        const hexVertices: MosaicPoint[] = [
          { x: cx, y: cy - hh },
          { x: cx + hw, y: cy - hh * 0.5 },
          { x: cx + hw, y: cy + hh * 0.5 },
          { x: cx, y: cy + hh },
          { x: cx - hw, y: cy + hh * 0.5 },
          { x: cx - hw, y: cy - hh * 0.5 },
        ];
        cells.push({
          index: cells.length,
          col,
          row,
          x: cx - hw,
          y: cy - hh,
          w: hexW,
          h: hexH,
          cx,
          cy,
          pitchX: col + 0.5 + ((row & 1) === 1 ? 0.5 : 0),
          pitchY: (row * 0.75 + 0.25) * HEX_HEIGHT_OVER_WIDTH,
          hexVertices,
        });
      }
    }

    return { cells, columns: cols, rows };
  }

  const tileAspect = tileShapeAspect(shape);
  const tileW = 1 / cols;
  // In pixel space, tileW_px / tileH_px = tileAspect => tileH_norm = (tileW * aspect) / tileAspect
  const idealRows = (cols * tileAspect) / aspect;
  const rows = Math.max(4, Math.round(idealRows));
  const tileH = 1 / rows;
  const cells: MosaicTileCell[] = [];

  for (let row = 0; row < rows; row += 1) {
    const y = row * tileH;
    const cy = y + tileH * 0.5;
    for (let col = 0; col < cols; col += 1) {
      const x = col * tileW;
      const cx = x + tileW * 0.5;
      cells.push({
        index: cells.length,
        col,
        row,
        x,
        y,
        w: tileW,
        h: tileH,
        cx,
        cy,
        pitchX: col + 0.5,
        pitchY: row + 0.5,
      });
    }
  }

  return { cells, columns: cols, rows };
}

/** True Euclidean distance between two tile centers in tile-step units. */
export function tilePitchDistance(a: MosaicTileCell, b: MosaicTileCell): number {
  return Math.hypot(a.pitchX - b.pitchX, a.pitchY - b.pitchY);
}

/** True when normalized offset `(ux, uy)` in `[-1, 1] × [-1, 1]` lies inside a pointy-top regular hexagon. */
export function isInsidePointyHex(ux: number, uy: number): boolean {
  const ax = Math.abs(ux);
  const ay = Math.abs(uy);
  return ax <= 1 && ay <= 1 && ax * 0.5 + ay <= 1;
}

/** Exact hit test mapping normalized canvas coordinates `(nx, ny)` in `[0, 1]` to a tile index, or `-1`. */
export function hitTestMosaicTile(
  cells: readonly MosaicTileCell[],
  nx: number,
  ny: number,
  shape: MosaicTileShape,
): number {
  if (nx < 0 || ny < 0 || nx > 1 || ny > 1) return -1;

  if (shape === 'hexagon') {
    let best = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i]!;
      if (nx < cell.x || nx > cell.x + cell.w || ny < cell.y || ny > cell.y + cell.h) continue;
      const ux = (nx - cell.cx) / (cell.w * 0.5);
      const uy = (ny - cell.cy) / (cell.h * 0.5);
      if (isInsidePointyHex(ux, uy)) {
        const d = ux * ux + uy * uy;
        if (d < bestDistSq) {
          bestDistSq = d;
          best = i;
        }
      }
    }
    return best;
  }

  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i]!;
    if (nx >= cell.x && nx <= cell.x + cell.w && ny >= cell.y && ny <= cell.y + cell.h) {
      return i;
    }
  }
  return -1;
}

export interface CropRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

/**
 * Computes the largest cover-crop rectangle inside `srcW × srcH` matching `dstAspect`,
 * centered as closely as possible on the saliency focus `(cropX, cropY)` in `[0, 1]`.
 */
export function computeCoverCropRect(
  srcW: number,
  srcH: number,
  dstAspect: number,
  cropX: number,
  cropY: number,
): CropRect {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const srcAspect = safeW / safeH;

  let sw = safeW;
  let sh = safeH;
  if (srcAspect > dstAspect) {
    sw = safeH * dstAspect;
  } else if (srcAspect < dstAspect) {
    sh = safeW / dstAspect;
  }

  const cx = Math.min(1, Math.max(0, cropX)) * safeW;
  const cy = Math.min(1, Math.max(0, cropY)) * safeH;
  const sx = Math.min(Math.max(0, cx - sw * 0.5), safeW - sw);
  const sy = Math.min(Math.max(0, cy - sh * 0.5), safeH - sh);

  return { sx, sy, sw, sh };
}

/** Returns inset pixel-space rect (or hex vertices) accounting for `gapRatio`. */
export function insetTilePixelBox(
  cell: MosaicTileCell,
  canvasW: number,
  canvasH: number,
  gapRatio: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const rawX = cell.x * canvasW;
  const rawY = cell.y * canvasH;
  const rawW = cell.w * canvasW;
  const rawH = cell.h * canvasH;
  const gapPx = Math.max(0, Math.min(0.16, gapRatio)) * Math.min(rawW, rawH) * 0.5;
  return {
    x: rawX + gapPx,
    y: rawY + gapPx,
    w: Math.max(1, rawW - gapPx * 2),
    h: Math.max(1, rawH - gapPx * 2),
  };
}

/** Pixel-space inset vertices for a hexagon tile, scaled uniformly toward its center by `1 - gapRatio`. */
export function insetHexPixelVertices(
  cell: MosaicTileCell,
  canvasW: number,
  canvasH: number,
  gapRatio: number,
): readonly MosaicPoint[] {
  const cx = cell.cx * canvasW;
  const cy = cell.cy * canvasH;
  const scale = Math.max(0.75, 1 - Math.max(0, Math.min(0.16, gapRatio)));
  const verts = cell.hexVertices ?? [];
  return verts.map((pt) => ({
    x: cx + (pt.x * canvasW - cx) * scale,
    y: cy + (pt.y * canvasH - cy) * scale,
  }));
}
