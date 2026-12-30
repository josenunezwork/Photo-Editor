/**
 * Where an even ground really ends beside a cut. It runs on through soft shadows and stops at the first step, however faint: so it finds the pale
 * rim of a card, or a thin part, that each finder took for ground, and the sliver of ground between the cut and the thing's own strong edge.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { lookAt } from '@/lib/selection/groundAround';

import { grown } from './grown';

export interface GroundEnd {
  /** Parts beside the cut that are not ground, and parts of the cut that are: cells of the copy. */
  readonly eaten: readonly (readonly number[])[]; readonly ground: readonly (readonly number[])[];
  /** Places shut in by the thing that have the very color of an even ground: gaps between the loops of a cord, or white print. Colors cannot tell which. */
  readonly inside: readonly (readonly number[])[];
  /** 1 where the photo shows ground or its shade: a mend that covers much of this is none. */
  readonly isGround: Uint8Array;
}
/** The ground is read this far from the cut and more, as a share of its long side; and it is even when three in four places differ by less than this, in Lab. */
const AWAY = 0.04, EVEN = 3;
/** A ground whose light changes is as good, as long as no step from cell to cell is larger than this at nine in ten places. */
const SMOOTH = 0.8;
/** Shade has the ground's hue, so near to it in Lab, and is at most so much darker; a part with the thing round so much of it is none: the white head of a drum. */
const HUE = 3.5, DEEP = 45, CLOSED = 0.9;
/** Shade takes on some of the thing's color, the more the darker it is; and what hangs under the thing alone, held from above so far, is its shadow or mirror image. */
const TINT = 0.45, UNDER = 0.7;
/** So near to the ground's color, in Lab, a place is ground; and so small a step from cell to cell a shadow makes, on a ground without grain and at most. */
const SAME = 1.5, SOFT_LEAST = 1.2, SOFT = 2, GRAIN = 3;
/** A soft edge is so many cells wide, and what is no wider is only that. */
const FRINGE = 2;
/** A part of the thing ends against the ground in a step of its own, so large from cell to cell in Lab; a deep shadow and an edge out of focus do not. */
const SHARP = 3.5;
/** The least part, as a share of the thing; and how much of its rim must lie against the cut. */
const LEAST = 0.0006, HELD = 0.15;
/** What is shut in is no larger than this, as a share of the thing: more is its own color. */
const SHUT = 0.04;

/** `cover` is as large as `photo`, a copy of about a thousand pixels. */
export function groundEnd(photo: Pixels, cover: Uint8Array): GroundEnd {
  const { height: h, width: w } = photo, on = cover.map((value) => Number(value >= 128)), all = on.reduce((sum, one) => sum + one, 0);
  const none: GroundEnd = { eaten: [], ground: [], inside: [], isGround: new Uint8Array(w * h) };
  if (all < 400) return none;
  const { lab } = lookAt(photo, on, 1, w, h, { x0: 0, y0: 0, x1: w, y1: h }), far = grown(on, w, h, Math.max(4, Math.round(Math.max(w, h) * AWAY))), at: number[] = [], isIn = (p: number): boolean => { const x = p % w; return x > 1 && x < w - 2 && p >= w * 2 && p < w * (h - 2); };
  for (let p = 0; p < w * h; p += 3) if (!far[p] && isIn(p)) at.push(p);
  if (at.length < 60) return none;
  const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!, mid = [0, 1, 2].map((c) => middle(at.map((p) => lab[p * 3 + c]!)));
  const apart = (p: number, q: number): number => Math.hypot(lab[p * 3]! - lab[q * 3]!, lab[p * 3 + 1]! - lab[q * 3 + 1]!, lab[p * 3 + 2]! - lab[q * 3 + 2]!), off = (p: number): number => Math.hypot(lab[p * 3]! - mid[0]!, lab[p * 3 + 1]! - mid[1]!, lab[p * 3 + 2]! - mid[2]!);
  const step = (p: number): number => Math.max(apart(p + 1, p - 1), apart(p + w, p - w)) / 2, most = (values: number[], share: number): number => values.sort((a, b) => a - b)[Math.floor(values.length * share)]!, usual = most(at.map(off), 0.75), isEven = usual <= EVEN, grain = most(at.map(step), 0.9), soft = Math.min(SOFT, Math.max(SOFT_LEAST, grain * GRAIN));
  if (!isEven && grain > SMOOTH) return none;
  const same = isEven ? Math.max(SAME, usual * 2) : 0, runsOn = (p: number): boolean => off(p) < same || step(p) < soft, ground = new Uint8Array(w * h), front: number[] = [];
  for (let p = 0; p < w * h; p += 1) if (isIn(p) && !on[p] && (isEven ? off(p) < same : !far[p])) { ground[p] = 1; front.push(p); }
  while (front.length) { const p = front.pop()!; for (const q of [p + 1, p - 1, p + w, p - w]) if (!ground[q] && isIn(q) && runsOn(q)) { ground[q] = 1; front.push(q); } }
  // Where the light changes nobody can tell an opening from a pale part of the thing.
  const beyond = labelComponents(on.map((one) => 1 - one), w, h, 4), outside = new Set(beyond.components.filter(({ touchesFrame }) => touchesFrame).map(({ id }) => id)), isLeft = (p: number): boolean => !on[p] && !ground[p] && isIn(p) && (isEven || outside.has(beyond.labels[p]!)), isThing = (p: number): boolean => on[p] === 1;
  const isShade = (p: number): boolean => { const down = mid[0]! - lab[p * 3]!; return down > -1 && down < (isEven ? DEEP : 100) && Math.hypot(lab[p * 3 + 1]! - mid[1]!, lab[p * 3 + 2]! - mid[2]!) < Math.max(HUE, down * TINT); };
  const isUnder = (mine: readonly number[]): boolean => { const own = new Set(mine), touches = (by: number): number => mine.filter((p) => !own.has(p + by) && [1, 2, 3, 4].some((n) => on[p + by * n])).length, above = touches(-w); return above > UNDER * (above + touches(w) + touches(1) + touches(-1)); };
  const closed = parts(isLeft, isThing, CLOSED), taken = new Set(closed.flat());
  const isSharp = (mine: readonly number[]): boolean => {
    const own = new Set(mine), rim = mine.filter((p) => [p + 1, p - 1, p + w, p - w].some((q) => !on[q] && !own.has(q)));
    return rim.length > 0 && middle(rim.map((p) => { let top = 0; for (let v = -FRINGE; v <= FRINGE; v += 1) for (let u = -FRINGE; u <= FRINGE; u += 1) if (isIn(p + v * w + u)) top = Math.max(top, step(p + v * w + u)); return top; })) > SHARP;
  };
  const eaten = [...closed, ...parts((p) => isLeft(p) && !taken.has(p) && !isShade(p), isThing, HELD).filter((mine) => !isUnder(mine) && isSharp(mine))];
  const inside = isEven ? parts((p) => on[p] === 1 && !ground[p] && off(p) < SAME && step(p) < soft, () => true, 0).filter(({ length }) => length < all * SHUT) : [];
  return { eaten, inside, isGround: ground.map((one, p) => Number(one === 1 || (!on[p] && !taken.has(p) && isShade(p)))), ground: parts((p) => on[p] === 1 && ground[p] === 1, (p) => on[p] === 0, HELD) };

  /** What is wider than a soft edge, with the soft edge around it. */
  function parts(is: (p: number) => boolean, isBeside: (p: number) => boolean, held: number): number[][] {
    const mask = new Uint8Array(w * h).map((_, p) => Number(is(p))), core = grown(mask.map((one) => 1 - one), w, h, FRINGE).map((one) => 1 - one), wide = grown(core, w, h, FRINGE).map((one, p) => one & mask[p]!);
    const { components, labels } = labelComponents(wide, w, h, 4), cells = new Map(components.filter(({ pixels }) => pixels > all * LEAST).map(({ id }) => [id, [] as number[]])), near = grown(new Uint8Array(w * h).map((_, p) => Number(isBeside(p))), w, h, FRINGE);
    labels.forEach((id, p) => { cells.get(id)?.push(p); });
    return [...cells.values()].filter((mine) => { const own = new Set(mine), rim = mine.filter((p) => [p + 1, p - 1, p + w, p - w].some((q) => !own.has(q))); return rim.filter((p) => near[p]).length > rim.length * held; });
  }
}
