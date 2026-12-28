import { eyeColor } from './snapPath';
import { feelFor, LEAST_SURE } from './feel';
import { cutOut, LINEAR, shrunk, toByteFast } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { coverInside, rectAround, type PressedPoint } from './shape';
import { gauss } from './shadowRim';
import type { HandPoint } from './snapPath';

/**
 * The shadow of a thing that has none. The path runs along its foot, where it rests on the ground. What makes a thing stand
 * is the dark line right there: from it the shadow gets paler and softer, on every side a little and farther away from the
 * light. Only the ground gets darker, and all its colors by the same factor, so that its grain and its hue stay.
 */

/** Longer side of the picture the shadow is worked out on. */
const GRID = 640;
/** How far a shadow falls, as shares of the foot's width: away from the light, and up the picture, where the ground goes back. */
const FALLS: Readonly<Record<'left' | 'right' | 'above' | 'behind', HandPoint>> = { left: { x: 1.1, y: -0.24 }, right: { x: -1.1, y: -0.24 }, above: { x: 0, y: 0 }, behind: { x: 0, y: 0.3 } };
/** So far, in the same measure, a shadow to the side may be seen at all, its soft end included. */
const REACH = 1.7;
/** Shares of the strength that the line at the foot has: all around the thing, and away from the light. */
const AROUND = 0.65, AWAY = 0.95;
/** How unlike the ground beside it a place may look and still be ground. */
const LIKE = 0.05, UNLIKE = 0.11, NEXT = 0.03;
/** Rows the edge of the ground may climb from one column to the next and still be the foot, not the thing's side. */
const STEEP = 4;
/** How far back the corners of a foot lie at most, as a share of its width: what climbs higher is a handle or a side. */
const DEEPEST = 0.23;
/** Beside the thing a shadow lies flat: how steeply, seen from the end of the foot, it may still climb, and from where on there is none. A belly that hangs out over the foot stays clear, also one with the color of the ground. */
const FLAT = 0.4, STEEPEST = 0.85;

/** So much of a circle's roundness a foot shows where the ground is seen as steeply as `FALLS` supposes; what is seen nearly from the side throws a flat shadow, but never a line. */
const FROM_ABOVE = 0.27, LOWEST = 0.2;

/**
 * How steeply the ground is seen, from the curve of the foot's middle part: 1 as `FALLS` supposes, less from lower down. Its
 * ends often run up a round corner of the thing: `foot` comes back without what is higher than that curve would go.
 */
function onGround(foot: readonly PressedPoint[]): { readonly foot: readonly PressedPoint[]; readonly steep: number } {
  const a = foot[0]!, b = foot.at(-1)!, half = (b.x - a.x) / 2, mid = a.x + half, OUT = 0.6;
  const heightAt = (x: number): number => { const i = Math.max(1, foot.findIndex((p) => p.x >= x)), p = foot[i - 1]!, q = foot[i]!; return p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x || 1); };
  const left = heightAt(mid - half * OUT), right = heightAt(mid + half * OUT), low = heightAt(mid), lean = (right - left) / (2 * half * OUT);
  const round = Math.max(LOWEST * FROM_ABOVE, (low - (left + right) / 2) / (half * (1 - Math.sqrt(1 - OUT * OUT))));
  return { foot: foot.map((p) => ({ ...p, y: Math.max(p.y, low + lean * (p.x - mid) - round * half) })), steep: Math.min(1, round / FROM_ABOVE) };
}

/** How much the ground right under the foot differs from place to place: a carpet is no less ground for its dark tufts. */
function grainUnder(photo: HandTask['photo'], line: readonly HandPoint[], wide: number): number {
  const all: number[] = [], own = new Float32Array(3), sum = [0, 0, 0], STEPS = 40;
  for (const down of [0.05, 0.065, 0.08]) for (let i = 0; i < STEPS; i += 1) {
    const p = line[Math.floor(i / STEPS * line.length)]!, y = p.y + wide * down;
    if (p.x < 0 || p.x >= photo.width || y < 0 || y >= photo.height) continue;
    eyeColor(photo, p.x, y, own, 0);
    for (let c = 0; c < 3; c += 1) { all.push(own[c]!); sum[c]! += own[c]!; }
  }
  const n = all.length / 3;
  return n < 2 ? 0 : Math.min(0.08, Math.sqrt(all.reduce((s, v, i) => s + (v - sum[i % 3]! / n) ** 2, 0) / n));
}

export async function castShadow({ photo, stroke, scale }: HandTask): Promise<HandAnswer> {
  const felt = feelFor(photo, stroke, scale), line = felt.sure >= LEAST_SURE ? felt.line : stroke.path, xs = line.map((p) => p.x), wide = Math.max(...xs) - Math.min(...xs), note = felt.sure < LEAST_SURE && stroke.hold !== 'none' ? ' No clear edge lies there, so the path was used as given.' : '';
  const nothing = (say: string): HandAnswer => ({ say, patch: null, path: line }), rect = rectAround(line, wide * (stroke.lightFrom === 'left' || stroke.lightFrom === 'right' ? REACH : 1.05), photo);
  if (!rect || wide < 8 * scale) return nothing('"path" runs along the foot of the thing, from its left end to its right end.');
  const k = Math.max(1, Math.max(rect.w, rect.h) / GRID), small = shrunk(photo, rect, k), { width: w, height: h } = small, kx = rect.w / w, ky = rect.h / h, long = wide / kx;
  const foot = (line[0]!.x <= line.at(-1)!.x ? [...line] : [...line].reverse()).map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky, press: 1 }));
  // For each column the height of the foot; beside the thing there is none.
  const footAt = new Float32Array(w).fill(-1);
  for (let i = 0; i + 1 < foot.length; i += 1) { const p = foot[i]!, q = foot[i + 1]!, [l, r] = p.x <= q.x ? [p, q] : [q, p]; for (let x = Math.max(0, Math.floor(l.x)); x <= Math.min(w - 1, r.x); x += 1) footAt[x] = Math.max(footAt[x]!, l.y + (q.x === p.x ? 0 : (r.y - l.y) * Math.min(1, Math.max(0, (x + 0.5 - l.x) / (r.x - l.x))))); }

  // The ground: from right under the foot over everything that goes on in about the same color, never through the foot.
  const eye = new Float32Array(w * h * 3), ground = new Float32Array(w * h), list: number[] = [], mean = [0, 0, 0];
  for (let i = 0; i < w * h; i += 1) eyeColor(small, i % w + 0.5, (i / w | 0) + 0.5, eye, i * 3);
  const off = Math.max(3, Math.round(long * 0.03));
  const grain = grainUnder(photo, line, wide);
  for (let x = 0; x < w; x += 1) { const y = Math.round(footAt[x]! + off); if (footAt[x]! >= 0 && y < h) { list.push(y * w + x); for (let c = 0; c < 3; c += 1) mean[c]! += eye[(y * w + x) * 3 + c]!; } }
  if (!list.length) return nothing('Below the path there is no ground to throw a shadow on.');
  const seeds = list.length, apart = (i: number, to: ArrayLike<number>, at: number) => Math.hypot(eye[i * 3]! - to[at]!, eye[i * 3 + 1]! - to[at + 1]!, eye[i * 3 + 2]! - to[at + 2]!);
  for (let c = 0; c < 3; c += 1) mean[c]! /= seeds;
  const above = (i: number) => { const x = i % w; return footAt[x]! >= 0 && (i / w | 0) + 0.5 < footAt[x]!; };
  for (const i of list) ground[i] = 1;
  for (let i = list.pop(); i !== undefined; i = list.pop()) {
    const x = i % w;
    for (const next of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (next >= 0 && next < w * h && !ground[next] && !above(next) && apart(next, eye, i * 3) < NEXT + grain && apart(next, mean, 0) < 2 * UNLIKE + 2 * grain) { ground[next] = 1; list.push(next); }
  }
  // A line that stops short of the thing's round corners would leave the shadow hidden behind it: go on along the edge of the ground.
  const lowest = Math.max(...foot.map((p) => p.y)), onward = (step: 1 | -1): void => {
    const end = step > 0 ? foot.at(-1)! : foot[0]!;
    let x = Math.floor(end.x), y = end.y;
    for (let n = 1; n < long * 0.25; n += 1) {
      x += step;
      let top = Math.round(y + off);
      if (x < 0 || x >= w || top >= h || !ground[top * w + x]) return;
      for (let gap = 1; gap <= 3 && top - gap >= 0; gap += 1) if (ground[(top - gap) * w + x]) { top -= gap; gap = 0; }
      if (top > y + 2 || top < y - STEEP || top < lowest - long * DEEPEST) return;
      y = top; footAt[x] = y;
      foot[step > 0 ? 'push' : 'unshift']({ x: x + 0.5, y, press: 1 });
    }
  };
  onward(1); onward(-1);
  const { foot: resting, steep } = onGround(foot), a = resting[0]!, b = resting.at(-1)!;
  // What the ground looks like at each place, from the ground around it: the thing's edge is told from it pixel by pixel.
  const near = Math.max(2, long * 0.03), spread = gauss(ground, w, h, near), looks = [0, 1, 2].map((c) => gauss(ground.map((v, i) => v * eye[i * 3 + c]!), w, h, near));

  // The place the thing covers on the ground: its foot in front, and as much again behind it.
  const sag = Math.max(long * 0.1, ...resting.map((p) => p.y - (a.y + (b.y - a.y) * (p.x - a.x) / (b.x - a.x || 1)))), back = Array.from({ length: 24 }, (_, i) => { const t = 1 - (i + 0.5) / 24; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t - sag * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)) }; });
  const print = (dx: number, dy: number, soft: number): Float32Array => {
    const out = new Float32Array(w * h), cover = coverInside([...resting, ...back].map((p) => ({ x: p.x + dx, y: p.y + dy })), 0, { width: w, height: h });
    if (cover) for (let y = 0; y < cover.rect.h; y += 1) out.set(cover.data.subarray(y * cover.rect.w, (y + 1) * cover.rect.w), (y + cover.rect.y) * w + cover.rect.x);
    return gauss(out, w, h, Math.max(0.6, soft));
  };
  // On the side of the light the ground is lit up to the foot.
  const fall = FALLS[stroke.lightFrom!], falls = { x: fall.x, y: fall.y * steep }, lee = falls.x * long * 0.09, touch = print(lee / 3, long * 0.006, long * 0.02), around = print(lee, long * 0.02, long * 0.11), away = new Float32Array(w * h), STEPS = 14;
  if (falls.x || falls.y) for (let s = 1; s <= STEPS; s += 1) { const t = s / STEPS, one = print(falls.x * long * t, falls.y * long * t, long * (0.03 + 0.1 * t)), strong = (1 - t) ** 0.5; for (let i = 0; i < w * h; i += 1) away[i] = Math.max(away[i]!, one[i]! * strong); }
  // A running mean may end a hair below nothing.
  const deep = Float32Array.from(touch, (v, i) => 1 - (1 - Math.min(1, Math.max(0, 2 * v)) ** 1.5) * (1 - AROUND * Math.min(1, 2 * around[i]!)) * (1 - AWAY * away[i]!));

  const data = cutOut(photo, rect), own = new Float32Array(3), between = (plane: Float32Array, u: number, v: number) => { const x0 = Math.min(w - 1, u | 0), y0 = Math.min(h - 1, v | 0), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), s = u - x0, t = v - y0; return (plane[y0 * w + x0]! * (1 - s) + plane[y0 * w + x1]! * s) * (1 - t) + (plane[y1 * w + x0]! * (1 - s) + plane[y1 * w + x1]! * s) * t; };
  // How much of the shadow a place beside the foot may have, by how steeply it lies above the foot's end.
  const flat = (u: number, v: number): number => { const [out, up] = u > b.x ? [u - b.x, b.y - v] : u < a.x ? [a.x - u, a.y - v] : [1, 0]; return up <= 0 ? 1 : Math.min(1, Math.max(0, (STEEPEST - up / (out + long * 0.02)) / (STEEPEST - FLAT))); };
  // The foot runs on between two columns, and the shadow starts a cell above it: in steps it would leave a bright seam along the thing, whose own color keeps it clear.
  const rimAt = (u: number): number => { const x = Math.min(w - 1, u | 0), p = footAt[x]!, q = footAt[Math.min(w - 1, x + 1)]!; return p < 0 || q < 0 ? Math.max(p, q) : p + (q - p) * (u - x); };
  const shares = new Float32Array(rect.w * rect.h), darks = new Float32Array(rect.w * rect.h);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const at = (y * rect.w + x) * 4, u = Math.max(0, (x + 0.5) / kx - 0.5), v = Math.max(0, (y + 0.5) / ky - 0.5), dark = data[at + 3] ? between(deep, u, v) * flat((x + 0.5) / kx, (y + 0.5) / ky) : 0;
    let share = 0;
    if (dark > 0.004) {
      const rim = rimAt(u), sum = between(spread, u, v), below = rim < 0 ? 1 : Math.min(1, Math.max(0, y + 1 - rim * ky + Math.max(1, ky)));
      if (below > 0 && sum > 0.02) {
        eyeColor(photo, x + rect.x + 0.5, y + rect.y + 0.5, own, 0);
        const unlike = Math.hypot(...looks.map((plane, c) => between(plane, u, v) / sum - own[c]!));
        share = below * Math.min(1, Math.max(0, (UNLIKE + 3 * grain - unlike) / (UNLIKE - LIKE)));
      }
    }
    shares[at >> 2] = share; darks[at >> 2] = dark;
  }
  // A pixel that is part thing and part ground looks like neither and would stay as a light hair between them: it gets as much of the shadow as there is ground in it.
  const seen = (x: number, y: number, c: number): number => LINEAR[photo.data[((y + rect.y) * photo.width + x + rect.x) * 4 + c]!]!;
  const mixed = (i: number): number => {
    const x = i % rect.w, y = i / rect.w | 0;
    let most = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (Math.min(x, y) < 2 || x + 2 >= rect.w || y + 2 >= rect.h) continue;
      const beside = shares[i + dy * rect.w + dx]!;
      if (beside <= Math.max(most, shares[i]!)) continue;
      let up = 0, all = 0;
      for (let c = 0; c < 3; c += 1) { const thing = seen(x - 2 * dx, y - 2 * dy, c), way = seen(x + 2 * dx, y + 2 * dy, c) - thing; up += (seen(x, y, c) - thing) * way; all += way * way; }
      most = Math.max(most, beside * Math.min(1, Math.max(0, up / (all || 1))));
    }
    return most;
  };
  let any = false;
  for (let i = 0; i < shares.length; i += 1) {
    const at = i * 4, share = Math.max(shares[i]!, darks[i] ? mixed(i) : 0);
    if (share <= 0 || !darks[i]) { data[at + 3] = 0; continue; }
    const by = 2 ** (-stroke.amount * darks[i]! * share);
    for (let c = 0; c < 3; c += 1) data[at + c] = toByteFast(LINEAR[data[at + c]!]! * by);
    any = true;
  }
  return any ? { say: `Laid a shadow under the thing, darkest along its foot.${note}`, patch: { rect, data }, path: line, numbers: { moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } } : nothing('No ground was found below the path: run it along the foot of the thing.');
}
