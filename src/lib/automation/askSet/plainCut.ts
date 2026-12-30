/**
 * A second cut for a photo whose ground is plain. The finder sees best what is open and what is the thing; the ground sees every thin part that
 * differs from it. So the finder's cut stays, gets back each part with a hard edge that it lost, and its rim is worked out from the ground:
 * laid on the old ground it gives the photo again, so nothing of that ground comes along.
 */
import { boxOf, scaled } from '@/lib/automation/askChain/picture';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import { grown } from '@/lib/automation/cutTool/grown';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { BY_GROUND, PLAIN_DOUBT } from './byGround';
import { fewer } from './measure';
import type { Pixels } from './types';

/** The copy on which the ground is worked out, and the one on which lost parts are looked for. */
const FIELD = 200, LOOKED = 1000;
/** The ground is read this near to the edge of the photo first; more of that off its middle than `UNEVEN`, by more than `OFF`, and it is not plain. */
const FRAME = 0.04, OFF = 20, UNEVEN = 0.12;
/** Within so much of the ground, of 255, a pixel is ground, and at the least within this where the photo has hardly any grain; and this share of all that is not the thing must be. */
const LIKE = 10, LIKE_LEAST = 4, PLAIN = 0.6;
/** Lost parts are looked for at these distances from the ground, so that a thin leg is found inside of a soft shadow too. */
const LEVELS = [14, 40, 80] as const;
/** So many steps in from its line a part with a hard edge is off the ground by this much more than at the line. */
const STEPS = 3, HARD = 34;
/** The least lost part, as a share of the thing. */
const LEAST = 0.0004;
/** Half the width of the rim that is worked out, and how deep old ground can lie in a cut, in steps of the finder's grid; the last only where nothing of the thing is as light. */
const RIM = 1.5, DEEP = 4, GRID = 1024;
/** A hole smaller than this, as a share of the thing, may be a pale spot that the finder took for one: nothing is taken away around it. */
const HOLE = 0.002;
/** A thing that differs less from its ground than this at the rim keeps the finder's own line there. */
const FAINT = 30;

/** A cast shadow is the ground in less light: darker by at least the first and at most the second in every color alike, and as smooth. */
const SHADE_LEAST = 0.03, SHADE_MOST = 0.55, SHADE_TINT = 0.06, SMOOTH = 10;

type Field = (x: number, y: number, c: number) => number;
/** The light of a plain ground falls off slowly: each channel as a slope and a bend over the photo. Null where the ground is not plain. */
function groundField(photo: Pixels, seen: Uint8Array): { readonly field: Field; readonly isFrame: (p: number) => boolean } | null {
  const { data, height, width } = scaled(photo, FIELD), mask = grown(Uint8Array.from(fewer(seen, photo.width, width, height, width / photo.width), (value) => Number(value >= 40)), width, height, 3), rim = Math.max(2, Math.round(Math.max(width, height) * FRAME)), free: number[] = [], frame: number[] = [];
  mask.forEach((isThing, p) => { if (isThing) return; const x = p % width, y = (p - x) / width; free.push(p); if (Math.min(x, y, width - 1 - x, height - 1 - y) < rim) frame.push(p); });
  if (frame.length < 60) return null;
  const middle = [0, 1, 2].map((c) => frame.map((p) => data[p * 4 + c]!).sort((a, b) => a - b)[frame.length >> 1]!), terms = (x: number, y: number): number[] => { const u = x / width - 0.5, v = y / height - 0.5; return [1, u, v, u * u, u * v, v * v]; };
  let by = middle.map((value) => [value, 0, 0, 0, 0, 0]);
  const at = (c: number, t: readonly number[]): number => Math.min(255, t.reduce((sum, value, n) => sum + value * by[c]![n]!, 0)), off = (p: number): number => { const t = terms(p % width, Math.floor(p / width)); return Math.max(...middle.map((_, c) => Math.abs(data[p * 4 + c]! - at(c, t)))); };
  // The light may fall off by more than the last of these; what differs by more than the first is something else.
  for (const most of [OFF * 3, OFF * 1.5, OFF, LIKE]) {
    const mine = free.filter((p) => off(p) <= most);
    if (mine.length < 60) return null;
    by = middle.map((_, c) => solved(mine.map((p) => ({ t: terms(p % width, Math.floor(p / width)), value: data[p * 4 + c]! }))));
  }
  if (frame.filter((p) => off(p) > OFF).length > frame.length * UNEVEN || free.filter((p) => off(p) <= LIKE).length < free.length * PLAIN) return null;
  const around = new Set(frame);
  return { field: (x, y, c) => at(c, terms(x * width / photo.width, y * height / photo.height)), isFrame: (p) => around.has(Math.min(height - 1, Math.floor(Math.floor(p / photo.width) * height / photo.height)) * width + Math.min(width - 1, Math.floor(p % photo.width * width / photo.width))) };
}
/** Least squares, held a little so that a corner nobody sees does not run away. */
function solved(all: readonly { readonly t: readonly number[]; readonly value: number }[]): number[] {
  const n = 6, rows = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_unused, j) => (i === j && i > 0 ? all.length * 1e-4 : 0)));
  for (const { t, value } of all) for (let i = 0; i < n; i += 1) { for (let j = 0; j < n; j += 1) rows[i]![j]! += t[i]! * t[j]!; rows[i]![n]! += t[i]! * value; }
  for (let i = 0; i < n; i += 1) for (let k = 0; k < n; k += 1) if (k !== i) { const f = rows[k]![i]! / rows[i]![i]!; for (let j = i; j <= n; j += 1) rows[k]![j]! -= f * rows[i]![j]!; }
  return rows.map((row, i) => row[n]! / row[i]!);
}

/** The ground of the whole photo, eight pixels at a time: it changes slowly. */
function groundOf({ height, width }: Pixels, field: Field): (p: number, c: number) => number {
  const cell = 8, wide = Math.ceil(width / cell), all = new Float32Array(wide * Math.ceil(height / cell) * 3);
  for (let n = 0; n < all.length / 3; n += 1) for (let c = 0; c < 3; c += 1) all[n * 3 + c] = field((n % wide + 0.5) * cell, (Math.floor(n / wide) + 0.5) * cell, c);
  return (p, c) => all[(Math.floor(Math.floor(p / width) / cell) * wide + Math.floor(p % width / cell)) * 3 + c]!;
}
function offGround({ data, height, width }: Pixels, ground: (p: number, c: number) => number): Uint8Array {
  const off = new Uint8Array(width * height);
  for (let p = 0; p < off.length; p += 1) off[p] = Math.max(Math.abs(data[p * 4]! - ground(p, 0)), Math.abs(data[p * 4 + 1]! - ground(p, 1)), Math.abs(data[p * 4 + 2]! - ground(p, 2)));
  return off;
}

/** How far the grain of the photo takes its ground off itself: all but a tenth of the frame lies nearer, as a glow round the thing can reach into it. */
function grainOf(off: Uint8Array, isFrame: (p: number) => boolean): number {
  const counts = new Uint32Array(256);
  let all = 0;
  for (let p = 0; p < off.length; p += 7) if (off[p]! <= OFF && isFrame(p)) { counts[off[p]!]! += 1; all += 1; }
  let level = 0;
  for (let past = counts[0]!; level < LIKE && past < all * 0.9; past += counts[level]!) level += 1;
  return Math.max(LIKE_LEAST, Math.min(LIKE, level + 1));
}

/** Parts with a hard edge that the finder did not see and that hang together with the thing, or lie within its bounds. A shadow has none. */
function lostParts(off: Uint8Array, seen: Uint8Array, width: number, height: number): Uint8Array {
  const near = grown(seen, width, height, 2), size = seen.reduce((sum, value) => sum + value, 0), out = new Uint8Array(off.length), box = boxOf(seen, width, 1);
  if (!box) return out;
  for (const level of LEVELS) {
    const { components, labels } = labelComponents(off.map((value, p) => Number(!seen[p] && value >= level)), width, height, 8), hard = new Float64Array(components.length + 1), line = new Float64Array(components.length + 1), isBeside = new Uint8Array(components.length + 1);
    for (let p = 0; p < off.length; p += 1) {
      const id = labels[p]!;
      if (!id) continue;
      const x = p % width, y = (p - x) / width;
      if (near[p] || (x >= box.left && x < box.right && y >= box.top && y < box.bottom)) isBeside[id] = 1;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const u = x + dx, v = y + dy, q = v * width + u;
        if (u < 0 || v < 0 || u >= width || v >= height || labels[q] || near[q]) continue;
        let most = 0;
        for (let step = 0; step <= STEPS; step += 1) { const i = x - dx * step, j = y - dy * step; if (i >= 0 && j >= 0 && i < width && j < height) most = Math.max(most, off[j * width + i]!); }
        line[id]! += 1;
        if (most - off[q]! >= HARD) hard[id]! += 1;
      }
    }
    const mine = new Set(components.filter(({ id, pixels, touchesFrame }) => pixels > size * LEAST && isBeside[id] && !(touchesFrame && level === LEVELS[0]) && hard[id]! > line[id]! * 0.6).map(({ id }) => id));
    labels.forEach((id, p) => { if (mine.has(id)) out[p] = 1; });
  }
  return out;
}

function shadeOf({ data, width }: Pixels, on: Uint8Array, seen: Uint8Array, off: Uint8Array, ground: (p: number, c: number) => number): number {
  let won = 0, shade = 0;
  for (let p = width; p < on.length - width; p += 1) {
    if (!on[p] || seen[p]! >= 128) continue;
    won += 1;
    const light = [0, 1, 2].map((c) => data[p * 4 + c]! / Math.max(1, ground(p, c))), most = Math.max(...light), least = Math.min(...light), beside = [p, p - 1, p + 1, p - width, p + width].map((q) => off[q]!);
    if (most < 1 - SHADE_LEAST && least > 1 - SHADE_MOST && most - least < SHADE_TINT && Math.max(...beside) - Math.min(...beside) <= SMOOTH) shade += 1;
  }
  return won > on.reduce((sum, value) => sum + value, 0) * LEAST ? shade / won : 0;
}

/** Steps from the open ground, up to `most`: the ground outside, and every opening that is no pale spot. A large photo's maps go as soon as they are read. */
function stepsFromOpen(on: Uint8Array, width: number, height: number, most: number): Uint16Array {
  const { components, labels } = labelComponents(on.map((value) => 1 - value), width, height, 4), size = on.reduce((sum, value) => sum + value, 0), open = new Set(components.filter(({ pixels, touchesFrame }) => touchesFrame || pixels > size * HOLE).map(({ id }) => id));
  return stepsTo((p) => open.has(labels[p]!), width, height, most);
}
/** Old ground in the cut lies thinly along its line; where it goes in deeper the thing itself is as light. */
function peel(on: Uint8Array, isLike: (p: number) => boolean, width: number, height: number, reach: number): void {
  const deep = stepsFromOpen(on, width, height, reach + 1), { components, labels } = labelComponents(on.map((value, p) => Number(value && isLike(p))), width, height, 4), most = new Uint16Array(components.length + 1), least = new Uint16Array(components.length + 1).fill(65535);
  labels.forEach((id, p) => { if (id) { most[id] = Math.max(most[id]!, deep[p]!); least[id] = Math.min(least[id]!, deep[p]!); } });
  labels.forEach((id, p) => { if (id && least[id]! <= 1 && most[id]! <= reach) on[p] = 0; });
}

export interface PlainCut { readonly cover: Uint8Array; readonly made: { readonly left: number; readonly top: number; readonly pixels: Pixels }; /** The share of its line where the thing is as light as the ground: there nobody can tell them apart. */ readonly faint: number; /** The share of what came back that may be nothing but a shadow. */ readonly shade: number }

/** `seen`: the finder's cut, as large as the photo. Null where the ground is not plain, or nothing was seen. */
export function cutOnPlainGround(photo: Pixels, seen: Uint8Array): PlainCut | null {
  const { data, height, width } = photo, plain = groundField(photo, seen);
  if (!plain) return null;
  const ground = groundOf(photo, plain.field), off = offGround(photo, ground), like = grainOf(off, plain.isFrame), step = Math.max(1, Math.max(width, height) / GRID), by = Math.min(1, LOOKED / Math.max(width, height)), wide = Math.max(1, Math.round(width * by)), high = Math.max(1, Math.round(height * by));
  // The most of what a small pixel covers, so that a hair stays one.
  const small = new Uint8Array(wide * high), cell = (p: number): number => Math.min(high - 1, Math.floor(Math.floor(p / width) * by)) * wide + Math.min(wide - 1, Math.floor(p % width * by));
  for (let p = 0; p < off.length; p += 1) { const q = cell(p); if (off[p]! > small[q]!) small[q] = off[p]!; }
  const parts = grown(lostParts(small, Uint8Array.from(fewer(seen, width, wide, high, by), (value) => Number(value >= 128)), wide, high), wide, high, 1), on = new Uint8Array(off.length), reach = Math.ceil(DEEP * step);
  for (let p = 0; p < on.length; p += 1) on[p] = Number(seen[p]! >= 128 || (parts[cell(p)]! > 0 && off[p]! > like));
  peel(on, (p) => off[p]! <= like, width, height, reach);
  const box = boxOf(on, width, 1);
  if (!box) return null;
  const left = Math.max(0, box.left - 2), top = Math.max(0, box.top - 2), w = Math.min(width, box.right + 2) - left, h = Math.min(height, box.bottom + 2) - top, pixels: Pixels = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }, cover = new Uint8Array(off.length), rim = Math.max(1, Math.round(RIM * step)), inside = stepsTo((p) => !on[p], width, height, rim + 1);
  let line = 0, faint = 0;
  for (let v = 0; v < h; v += 1) for (let u = 0; u < w; u += 1) {
    const x = u + left, y = v + top, p = y * width + x, to = (v * w + u) * 4;
    if (!on[p]) continue;
    let a = 1;
    if (inside[p]! <= rim) {
      let ref = 0;
      for (let j = Math.max(0, y - rim); j <= Math.min(height - 1, y + rim); j += 1) for (let i = Math.max(0, x - rim); i <= Math.min(width - 1, x + rim); i += 1) if (on[j * width + i]) ref = Math.max(ref, off[j * width + i]!);
      if (inside[p] === 1) { line += 1; if (ref < FAINT) faint += 1; }
      a = ref < FAINT ? Math.max(seen[p]! / 255, 0.5) : Math.min(1, off[p]! / (ref * 0.9));
    }
    cover[p] = Math.round(a * 255);
    pixels.data[to + 3] = cover[p]!;
    if (cover[p]) for (let c = 0; c < 3; c += 1) { const g = ground(p, c); pixels.data[to + c] = a >= 1 ? data[p * 4 + c]! : g + (data[p * 4 + c]! - g) / a; }
  }
  return { cover, made: { left, top, pixels }, faint: line ? faint / line : 1, shade: shadeOf(photo, on, seen, off, ground) };
}

/** From this share of its line on where the thing is as light as its ground, its cut is not surer than one by color. */
const FAINT_LINE = 0.3;
/** With more than this share of shadow in what came back, the old shadow may lie in the cut. */
const MOST_SHADE = 0.2;
/** With less than this share of it changed it is the same cut again: another look at that would be right by luck alone. */
const CHANGED = 0.0005;
export interface PlainTry extends Pick<PlainCut, 'cover' | 'made'> { /** What speaks against it. */ readonly doubt: string }
/** The cut along a plain ground as a try of its own. Null as well where nothing changes. */
export function plainTry(photo: Pixels, seen: Uint8Array): PlainTry | null {
  const one = cutOnPlainGround(photo, seen);
  if (!one) return null;
  const { cover, faint, made, shade } = one;
  let all = 0, other = 0;
  for (let p = 0; p < seen.length; p += 1) { const was = seen[p]! >= 128, is = cover[p]! >= 128; if (was) all += 1; if (was !== is) other += 1; }
  return !all || other < all * CHANGED ? null : { cover, made, doubt: faint > FAINT_LINE || shade > MOST_SHADE ? BY_GROUND : PLAIN_DOUBT };
}
