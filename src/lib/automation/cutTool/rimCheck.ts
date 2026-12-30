/** Whether the line of a cut lies on the edge the photo shows: with an edge a little farther out something is bitten off, with one farther in, or none at all, some of the ground may have come along. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { lookAt } from '@/lib/selection/groundAround';

export interface RimCheck {
  /** The longest stretch of the outline, as a share of it, with the photo's edge outside of it; inside of it; and with no edge at all. */
  readonly bitten: number; readonly beyond: number; readonly open: number;
}
/** So far from the line another edge is looked for, from and to, in pixels of the copy; how strong it must be, in Lab, and how weak the step at the line itself beside it. */
const FROM = 4, TO = 12, EDGE = 10, WEAK = 0.4, FAINT = 6;
/** Below this step there is no edge, in Lab. Cells of one stretch lie at most this far apart. */
const NONE = 5, NEAR = 3;

export function checkRim(photo: Pixels, cover: Uint8Array): RimCheck {
  const { height: h, width: w } = photo, on = cover.map((value) => Number(value >= 128)), { lab } = lookAt(photo, on, 1, w, h, { x0: 0, y0: 0, x1: w, y1: h }), rim: number[] = [], is = { bitten: new Uint8Array(w * h), beyond: new Uint8Array(w * h), open: new Uint8Array(w * h) };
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
  const longest = (set: Uint8Array): number => {
    let most = 0;
    for (const p of rim) if (set[p]) {
      const run = [p];
      set[p] = 0;
      for (const a of run) for (let v = -NEAR; v <= NEAR; v += 1) for (let u = -NEAR; u <= NEAR; u += 1) { const b = a + v * w + u; if (set[b]) { set[b] = 0; run.push(b); } }
      most = Math.max(most, run.length);
    }
    return rim.length ? most / rim.length : 0;
  };
  return { bitten: longest(is.bitten), beyond: longest(is.beyond), open: longest(is.open) };
}
