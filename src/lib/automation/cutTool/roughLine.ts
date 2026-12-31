/**
 * Whether the line of a cut is chewed: it wavers at a stretch where the photo has no edge under it. A fringe, a weave or a toothed rim wavers, too,
 * but its line lies on the edge the photo shows. Read off 60 saved cuts.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { colorsAt } from '@/lib/selection/groundAround';

import { atLeast } from './labelled';

export interface RoughLine {
  /** The share of it that wavers there. */
  readonly wavers: number;
  /** In how much of its worst stretch the photo's own edge runs beside it. Where there is none far and wide, as in white on white, nobody can say that the line is wrong. */
  readonly beside: number;
  /** How far it wavers at its worst stretch, in pixels of the copy, and where that is, as shares of the copy. */
  readonly worst: number; readonly at: { readonly x: number; readonly y: number };
}
/** The long side of the copy it is made for. */
export const ROUGH_EDGE = 1200;
/** The line evened a little, and much: what lies between them is its wavering. In points, one for each pixel. */
const LITTLE = 2.5, MUCH = 14;
/** So far to each side a stronger edge is looked for; the edge must lie so near to the line; weaker than this, in Lab, or than so much of that other one, there is none. */
const FAR = 14, NEAR = 2, NONE = 5, WEAK = 0.45;
/** From here on, in Lab, such an edge is plain to see. */
const PLAIN = 8;
/** From here on, in pixels, a point wavers. A stretch has so many points. */
const WAVERS = 1.2, STRETCH = 120, ON = 30;

/** `cover` is as large as `photo`. */
export function roughLine(photo: Pixels, cover: Uint8Array): RoughLine {
  const { height: h, width: w } = photo, on = atLeast(cover, 128), line = longest(on, w, h), n = line.length, none: RoughLine = { beside: 0, wavers: 0, worst: 0, at: { x: 0, y: 0 } };
  if (n < STRETCH) return none;
  const { at: read, lab } = colorsAt(photo), evened = (by: number): Float32Array => {
    const reach = Math.ceil(by * 2.5), weight = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / 2 / by / by)), all = weight.reduce((sum, one) => sum + one, 0), out = new Float32Array(n * 2);
    for (let i = 0; i < n; i += 1) for (let j = -reach; j <= reach; j += 1) { const p = line[(i + j + n) % n]!, by = weight[j + reach]! / all; out[i * 2]! += p % (w + 1) * by; out[i * 2 + 1]! += Math.floor(p / (w + 1)) * by; }
    return out;
  };
  const little = evened(LITTLE), much = evened(MUCH), place = (x: number, y: number): number => Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x))), apart = (a: number, b: number): number => (read(a), read(b), Math.hypot(lab[a * 3]! - lab[b * 3]!, lab[a * 3 + 1]! - lab[b * 3 + 1]!, lab[a * 3 + 2]! - lab[b * 3 + 2]!)), off = new Float32Array(n), isPlain = new Uint8Array(n);
  let wavers = 0;
  for (let i = 0; i < n; i += 1) {
    const x = little[i * 2]!, y = little[i * 2 + 1]!, a = (i + 4) % n * 2, b = (i - 4 + n) % n * 2, gx = little[a]! - little[b]!, gy = little[a + 1]! - little[b + 1]!, long = Math.hypot(gx, gy) || 1, nx = gy / long, ny = -gx / long;
    // Where the photo ends, or its frame, nobody sees an edge.
    if (Math.min(x, y, w - x, h - y) < NEAR + 1) continue;
    let here = 0, other = 0;
    for (let t = -FAR; t <= FAR; t += 1) { const step = apart(place(x + nx * (t - 1.5), y + ny * (t - 1.5)), place(x + nx * (t + 1.5), y + ny * (t + 1.5))); if (Math.abs(t) <= NEAR) here = Math.max(here, step); else if (Math.abs(t) > NEAR + 1) other = Math.max(other, step); }
    if (here >= NONE && here >= other * WEAK) continue;
    off[i] = Math.hypot(x - much[i * 2]!, y - much[i * 2 + 1]!); isPlain[i] = Number(off[i]! > 0 && other > PLAIN); if (off[i]! > WAVERS) wavers += 1;
  }
  let worst = 0, from = 0;
  for (let i = 0; i < n; i += ON) { let sum = 0; for (let j = 0; j < STRETCH; j += 1) sum += off[(i + j) % n]!; if (sum / STRETCH > worst) { worst = sum / STRETCH; from = i; } }
  let beside = 0;
  for (let j = 0; j < STRETCH; j += 1) beside += isPlain[(from + j) % n]! / STRETCH;
  const mid = (from + STRETCH / 2) % n * 2;
  return { beside, wavers: wavers / n, worst, at: { x: little[mid]! / w, y: little[mid + 1]! / h } };
}

/** The longest line round it, along the sides of its pixels: corners numbered in rows of one more than its width. */
function longest(on: Uint8Array, w: number, h: number): number[] {
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && on[y * w + x] === 1, seen = new Uint8Array(on.length);
  let best: number[] = [];
  for (let p = 0; p < on.length; p += 1) {
    const sx = p % w, sy = (p - sx) / w;
    if (!on[p] || seen[p] || inside(sx, sy - 1)) continue;
    const line: number[] = [];
    let x = sx, y = sy, d = 0;
    do {
      if (d === 0) seen[y * w + x] = 1;
      line.push(y * (w + 1) + x);
      x += d === 0 ? 1 : d === 2 ? -1 : 0; y += d === 1 ? 1 : d === 3 ? -1 : 0;
      const [left, right] = d === 0 ? [inside(x, y - 1), inside(x, y)] : d === 1 ? [inside(x, y), inside(x - 1, y)] : d === 2 ? [inside(x - 1, y), inside(x - 1, y - 1)] : [inside(x - 1, y - 1), inside(x, y - 1)];
      if (!right) d = (d + 1) % 4; else if (left) d = (d + 3) % 4;
    } while (x !== sx || y !== sy || d !== 0);
    if (line.length > best.length) best = line;
  }
  return best;
}
