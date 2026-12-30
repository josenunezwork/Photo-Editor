/**
 * Places shut in by a thing that have the very color of an even ground: a gap between the loops of a cord, or white print. Colors cannot tell
 * which of the two; they only tell where somebody has to look.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { lookAt } from '@/lib/selection/groundAround';

import { grown } from './grown';

/** The ground is read this far from the cut and more, as a share of its long side; and it is even when three in four places differ by less than this, in Lab. */
const AWAY = 0.04, EVEN = 3;
/** So near to the ground's color, in Lab, and with so small a step from cell to cell, a place looks like ground. */
const SAME = 1.5, STEP = 1.2;
/** A soft edge is so many cells wide, and what is no wider is only that. */
const FRINGE = 2;
/** The least and the largest such place, as shares of the thing: more is its own color. */
const LEAST = 0.0006, MOST = 0.04;

/** `cover` is as large as `photo`, a copy of about a thousand pixels; the places are cells of it. */
export function shutIn(photo: Pixels, cover: Uint8Array): readonly (readonly number[])[] {
  const { height: h, width: w } = photo, on = cover.map((value) => Number(value >= 128)), all = on.reduce((sum, one) => sum + one, 0);
  if (all < 400) return [];
  const { lab } = lookAt(photo, on, 1, w, h, { x0: 0, y0: 0, x1: w, y1: h }), far = grown(on, w, h, Math.max(4, Math.round(Math.max(w, h) * AWAY))), at: number[] = [], isIn = (p: number): boolean => { const x = p % w; return x > 1 && x < w - 2 && p >= w * 2 && p < w * (h - 2); };
  for (let p = 0; p < w * h; p += 3) if (!far[p] && isIn(p)) at.push(p);
  if (at.length < 60) return [];
  const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!, mid = [0, 1, 2].map((c) => middle(at.map((p) => lab[p * 3 + c]!)));
  const apart = (p: number, q: number): number => Math.hypot(lab[p * 3]! - lab[q * 3]!, lab[p * 3 + 1]! - lab[q * 3 + 1]!, lab[p * 3 + 2]! - lab[q * 3 + 2]!), off = (p: number): number => Math.hypot(lab[p * 3]! - mid[0]!, lab[p * 3 + 1]! - mid[1]!, lab[p * 3 + 2]! - mid[2]!);
  if (at.map(off).sort((a, b) => a - b)[Math.floor(at.length * 0.75)]! > EVEN) return [];
  const mask = on.map((one, p) => Number(one === 1 && isIn(p) && off(p) < SAME && Math.max(apart(p + 1, p - 1), apart(p + w, p - w)) / 2 < STEP)), core = grown(mask.map((one) => 1 - one), w, h, FRINGE).map((one) => 1 - one), wide = grown(core, w, h, FRINGE).map((one, p) => one & mask[p]!);
  const { components, labels } = labelComponents(wide, w, h, 4), cells = new Map(components.filter(({ pixels }) => pixels > all * LEAST && pixels < all * MOST).map(({ id }) => [id, [] as number[]]));
  labels.forEach((id, p) => { cells.get(id)?.push(p); });
  return [...cells.values()];
}
