/** What `clear` has to let stand, and what of the ground's grays is a thing and no shadow; all in the cells that `clear` reckons in. */
import type { Box, Picture } from './pictures';

/** What stays: an outline as x, y, x, y, or a picture that was cut out of this photo. */
export type Stay = readonly number[] | Picture;
/** From here on, of 255, a pixel of a cut-out is more than its softest rim. */
const SEEN = 8;
/** At the edge of a thing this share of what sets it off from the ground is lost within so many cells; a shadow fades out over more. */
const LOST = 0.6, WITHIN = 3;
/** Such an edge around about a sixth of it is enough: the rest may stand in a soft shadow of its own. */
const HARD = 0.5;

/** Whether a point lies in one of these outlines, each a list of x, y, x, y. */
const isWithin = (outlines: readonly (readonly number[])[], x: number, y: number): boolean => outlines.some((one) => {
  let isIn = false;
  for (let i = 0, j = one.length - 2; i < one.length; j = i, i += 2) { const ay = one[i + 1]!, by = one[j + 1]!; if ((ay > y) !== (by > y) && x < one[i]! + (y - ay) / (by - ay) * (one[j]! - one[i]!)) isIn = !isIn; }
  return isIn;
});

/** The cells of `by` pixels in this place of the photo that lie in one of these. */
export function cellsOf(all: readonly Stay[], photo: Picture, { bottom, left, right, top }: Box, by: number): Uint8Array {
  const wide = Math.floor((right - left) / by), high = Math.floor((bottom - top) / by), outlines = all.filter((one): one is readonly number[] => !('data' in one)), out = new Uint8Array(wide * high);
  if (outlines.length) for (let at = 0; at < out.length; at += 1) out[at] = Number(isWithin(outlines, left + (at % wide + 0.5) * by, top + (Math.floor(at / wide) + 0.5) * by));
  for (const one of all) if ('data' in one) {
    const fromX = one.left - (photo.left || 0) - left, fromY = one.top - (photo.top || 0) - top;
    for (let y = 0; y < one.height; y += 1) { const v = Math.floor((y + fromY) / by); if (v >= 0 && v < high) for (let x = 0; x < one.width; x += 1) { const u = Math.floor((x + fromX) / by); if (u >= 0 && u < wide && one.data[(y * one.width + x) * 4 + 3]! > SEEN) out[v * wide + u] = 1; } }
  }
  return out;
}

/** The cells beside a hard edge, on the side of the thing; `offs` tells how far each lies off the ground, and less than `least` is none. */
export function edgesIn(offs: Float32Array, wide: number, least: number): Uint8Array {
  return Uint8Array.from(offs, (off, at) => { const x = at % wide; return Number(off >= least && [x >= WITHIN ? at - WITHIN : -1, x < wide - WITHIN ? at + WITHIN : -1, at - WITHIN * wide, at + WITHIN * wide].some((to) => to >= 0 && to < offs.length && off - offs[to]! >= Math.max(least, off * LOST))); });
}
/** Which patches of a map have the hard edge of a thing: the ground right around each belongs to it, and what lies off by no more than `limit` is ground. */
export function hardPatches(map: Int32Array, many: number, offs: Float32Array, edges: Uint8Array, limit: number): boolean[] {
  const hard = new Uint32Array(many), round = new Uint32Array(many);
  map.forEach((label, at) => { if (edges[at]) hard[label]! += 1; else if (offs[at]! <= limit) round[label]! += 1; });
  return Array.from(hard, (one, label) => label > 0 && one > round[label]! * HARD);
}
