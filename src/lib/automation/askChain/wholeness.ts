/** Whether a thing is all there, or the photo itself ends in the middle of it. On a new ground one would see the flat cut. */
import type { Box, Size } from './types';

export type Side = 'left' | 'top' | 'right' | 'bottom';
/** So many pixels at the edge of the photo, and it is no speck. */
const LEAST = 4;
/** A round thing that only touches the edge gets wide quickly further in; one that is cut is nearly as wide at the edge as there. */
const INSIDE = 0.012, MOST_WIDER = 0.6;

/** The sides at which the photo cuts the thing under `cover` off. `cover` may be of a part of it alone: nothing is covered outside of that. */
export function cutOff(cover: Uint8Array, { height, width }: Size, area: Box = { left: 0, top: 0, right: width, bottom: height }): Side[] {
  const deep = Math.max(8, Math.round(Math.max(width, height) * INSIDE));
  /** How much of the thing lies on the line `in` pixels from that side. */
  const on = (side: Side, inwards: number): number => {
    const isRow = side === 'top' || side === 'bottom', far = side === 'left' || side === 'top' ? inwards : (isRow ? height : width) - 1 - inwards, wide = area.right - area.left;
    let sum = 0;
    if (isRow ? far < area.top || far >= area.bottom : far < area.left || far >= area.right) return 0;
    for (let i = 0; i < (isRow ? wide : area.bottom - area.top); i += 1) if (cover[isRow ? (far - area.top) * wide + i : i * wide + far - area.left]! >= 128) sum += 1;
    return sum;
  };
  if (Math.min(width, height) <= deep * 2) return [];
  return (['left', 'top', 'right', 'bottom'] as const).filter((side) => {
    // The outermost line is often half ground.
    const edge = Math.max(on(side, 0), on(side, 1));
    return edge >= LEAST && edge >= on(side, deep) * MOST_WIDER;
  });
}
