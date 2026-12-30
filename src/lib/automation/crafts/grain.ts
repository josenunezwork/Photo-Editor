/**
 * How strong the grain of a photo is, in steps of 255 of its light, read where it is flattest. A threshold that grows with it
 * neither cries out on a noisy phone photo nor sleeps on a clean studio one. Only at the photo's own size: made smaller, the grain is gone.
 */
import { whole, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

/** At most so many tiles each way, and the pixels each needs: 8 that are read, and a neighbor on every side. */
const ACROSS = 12, TILE = 8, ROOM = 10;
/** Of the 64 pixels of a tile so many must be solid, with solid neighbors; and the share of the tiles, the flattest, that counts. */
const LEAST = 48, FLATTEST = 0.15;
/** Not to be rounded: the median of |4c - l - r - u - d| over noise of one sigma. 20 is 4² + 4 · 1², 0.67449 the median of a bell's absolute value. */
const OF_SIGMA = 0.67449 * Math.sqrt(20);
/** Where there was a step already, so much of it may come on top of the grain: taken over as measured from the old seam and speckle checks. */
const OF_STEP = 0.35;

/** 0 to 255, as stored and not linear. Steps that are held against the grain are measured in this light, too. */
export const lumaAt = (data: Pixels['data'], at: number): number => 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;

/** So large a difference is still no sign, where the photo itself had a step of `step`. */
export const allowedStep = (grain: number, step: number): number => grain + OF_STEP * step;

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return (values[values.length >> 1]! + values[(values.length - 1) >> 1]!) / 2;
}

/** One sigma of the grain, in `at` or in the whole picture; null where nothing solid is large enough to tell. */
export function grainOf(photo: Pixels, at: Box = whole(photo)): number | null {
  const { data, width } = photo, box = within(at, photo), wide = box.right - box.left, high = box.bottom - box.top, row = width * 4;
  const columns = Math.min(ACROSS, Math.floor(wide / ROOM)), rows = Math.min(ACROSS, Math.floor(high / ROOM)), tiles: { readonly slope: number; readonly bends: readonly number[] }[] = [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < columns; c += 1) {
    const left = box.left + Math.floor((c + 0.5) * wide / columns) - TILE / 2, top = box.top + Math.floor((r + 0.5) * high / rows) - TILE / 2, bends: number[] = [];
    let slope = 0;
    for (let y = top; y < top + TILE; y += 1) for (let x = left; x < left + TILE; x += 1) {
      const p = y * row + x * 4;
      if ([p, p - 4, p + 4, p - row, p + row].some((q) => data[q + 3] !== 255)) continue;
      const l = lumaAt(data, p - 4), r2 = lumaAt(data, p + 4), u = lumaAt(data, p - row), d = lumaAt(data, p + row);
      bends.push(Math.abs(4 * lumaAt(data, p) - l - r2 - u - d));
      slope += Math.abs(r2 - l) + Math.abs(d - u);
    }
    if (bends.length >= LEAST) tiles.push({ slope: slope / bends.length, bends });
  }
  if (!tiles.length) return null;
  tiles.sort((a, b) => a.slope - b.slope);
  return median(tiles.slice(0, Math.ceil(tiles.length * FLATTEST)).flatMap(({ bends }) => bends)) / OF_SIGMA;
}
