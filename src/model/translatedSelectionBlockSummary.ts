import type { Selection } from './Selection';
import {
  attachSelectionBlockSummary,
  classifySingleBlock,
  getSelectionBlockSummary,
  SELECTION_BLOCK_INSIDE,
  SELECTION_BLOCK_OUTSIDE,
  SELECTION_BLOCK_SIZE,
} from './selectionBlockSummary';

/**
 * Derives and attaches a block summary for a whole-pixel translated selection
 * from `source`'s summary, classifying pixels only on non-uniform perimeter blocks.
 * Apart from `selectionBlockSummary.ts` because the decode worker loads that file and moves no selection.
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
