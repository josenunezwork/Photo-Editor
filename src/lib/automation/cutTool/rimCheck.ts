/** Whether the line of a cut lies on the edge the photo shows: with an edge a little farther out something is bitten off, with one farther in, or none at all, some of the ground may have come along. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { lookAt } from '@/lib/selection/groundAround';

import { atLeast } from './labelled';

export interface RimCheck {
  /** The longest stretch of the outline, as a share of it, with the photo's edge outside of it; inside of it; and with no edge at all. */
  readonly bitten: number; readonly beyond: number; readonly open: number;
  /** All those together that miss an edge the photo shows, too short to count alone: a ragged line has many. */
  readonly short: number;
}
/** So far from the line another edge is looked for, from and to, in pixels of the copy; how strong it must be, in Lab, and how weak the step at the line itself beside it. */
const FROM = 4, TO = 12, EDGE = 10, WEAK = 0.4, FAINT = 6;
/** Below this step there is no edge, in Lab. Cells of one stretch lie at most this far apart. */
const NONE = 5, NEAR = 3;

/** From these shares on a stretch speaks against a cut. */
export const RIM_DOUBT: RimCheck = { bitten: 0.0105, beyond: 0.0105, open: 0.03, short: 0.028 };
/** One stretch of the outline that does not lie on the photo's edge: its pixels, and its share of the outline. */
export interface RimStretch { readonly kind: 'bitten' | 'beyond' | 'open'; readonly cells: readonly number[]; readonly share: number }

export function checkRim(photo: Pixels, cover: Uint8Array): RimCheck {
  const most = { bitten: 0, beyond: 0, open: 0, short: 0 };
  for (const { kind, share } of rimStretches(photo, cover)) { most[kind] = Math.max(most[kind], share); if (kind !== 'open' && share <= RIM_DOUBT[kind]) most.short += share; }
  return most;
}

/** The colors of a copy, once for all the lines that are held against it. */
const COLORS = new WeakMap<Pixels, Float32Array>();
function colorsOf(photo: Pixels): Float32Array {
  const { height: h, width: w } = photo, had = COLORS.get(photo), lab = had ?? lookAt(photo, new Uint8Array(w * h), 1, w, h, { x0: 0, y0: 0, x1: w, y1: h }).lab;
  if (!had) COLORS.set(photo, lab);
  return lab;
}

export function rimStretches(photo: Pixels, cover: Uint8Array): readonly RimStretch[] {
  const { height: h, width: w } = photo, on = atLeast(cover, 128), lab = colorsOf(photo), rim: number[] = [], is = { bitten: new Uint8Array(w * h), beyond: new Uint8Array(w * h), open: new Uint8Array(w * h) };
  const apart = (a: number, b: number): number => Math.hypot(lab[a * 3]! - lab[b * 3]!, lab[a * 3 + 1]! - lab[b * 3 + 1]!, lab[a * 3 + 2]! - lab[b * 3 + 2]!), margin = TO + NEAR + 1;
  for (let y = margin; y < h - margin; y += 1) for (let x = margin; x < w - margin; x += 1) {
    const p = y * w + x;
    if (!on[p] || (on[p - 1] && on[p + 1] && on[p - w] && on[p + w])) continue;
    // Outward, from what lies round it.
    let nx = 0, ny = 0;
    for (let v = -5; v <= 5; v += 1) for (let u = -5; u <= 5; u += 1) if (on[p + v * w + u]) { nx -= u; ny -= v; }
    const long = Math.hypot(nx, ny);
    if (long < 1) continue;
    const at = (t: number): number => Math.round(y + ny / long * t) * w + Math.round(x + nx / long * t), step = (t: number): number => apart(at(t - 1), at(t + 2));
    let here = 0, out = 0, into = 0, any = 0;
    for (let t = -2; t <= 2; t += 1) here = Math.max(here, step(t));
    for (let t = -3; t <= 1; t += 1) any = Math.max(any, apart(at(t), at(t + 3)));
    for (let t = FROM; t <= TO; t += 1) { if (!on[at(t)]) out = Math.max(out, step(t)); into = Math.max(into, step(-t)); }
    rim.push(p);
    if (any < NONE) is.open[p] = 1;
    if (out > EDGE && here < out * WEAK) is.bitten[p] = 1; else if (into > EDGE && here < into * WEAK && here < FAINT) is.beyond[p] = 1;
  }
  return (['bitten', 'beyond', 'open'] as const).flatMap((kind) => runsOf(is[kind]).map((cells) => ({ kind, cells, share: cells.length / rim.length })));

  function runsOf(set: Uint8Array): number[][] {
    const out: number[][] = [];
    for (const p of rim) if (set[p]) {
      const run = [p];
      set[p] = 0;
      for (const a of run) for (let v = -NEAR; v <= NEAR; v += 1) for (let u = -NEAR; u <= NEAR; u += 1) { const b = a + v * w + u; if (set[b]) { set[b] = 0; run.push(b); } }
      out.push(run);
    }
    return out;
  }
}

/** So near to each other two outlines are the same line, in pixels of the copy; and at so much of a stretch. */
const SAME_LINE = 3, MOSTLY = 0.9;
/**
 * Whether another finder drew the same line at every doubtful stretch. White on white has no edge to see, and two that find the same
 * line there on their own are right. Where the photo has a stronger edge farther in they are not: both take a shadow along.
 */
export function isLineShared(photo: Pixels, cover: Uint8Array, other: Uint8Array): boolean {
  const { height: h, width: w } = photo, isRim = (p: number): boolean => other[p]! >= 128 && [p - 1, p + 1, p - w, p + w].some((q) => other[q]! < 128);
  const isNear = (p: number): boolean => { for (let v = -SAME_LINE; v <= SAME_LINE; v += 1) for (let u = -SAME_LINE; u <= SAME_LINE; u += 1) { const q = p + v * w + u; if (q >= w && q < (h - 1) * w && isRim(q)) return true; } return false; };
  return rimStretches(photo, cover).every(({ cells, kind, share }) => share <= RIM_DOUBT[kind] || (kind !== 'beyond' && cells.filter(isNear).length >= cells.length * MOSTLY));
}
