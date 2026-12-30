/**
 * A small thing goes, and the photo's own ground takes its place: free, on this Mac, and the same again each time. The ground is
 * copied from beside the hole by one shift, so its grain and its pattern stay real, and the slow light of the place is laid over it.
 * Where no part of the photo goes on as the ground around the hole does, it refuses: then only an image model can draw it.
 */
import { boxOf, cut, cutCover, wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { grown } from '@/lib/automation/cutTool/grown';
import { away } from '@/lib/automation/imagine/plane';

import { lumaAt } from './grain';

/** More pixels than this are no small thing. With cells of this edge, each then has open ground on one side. */
const MOST = 120_000, CELL = 256;
/** The ground around a hole that a copy is held against, the room past a hole's own size it is looked for in, and how solid it must be. */
const RING = 12, ROOM = 16, SOLID = 240;
/** Steps to a side of the first look; then around the best so many places pixel by pixel, or a fine pattern is met out of step. */
const STEPS = 96, BEST = 8;
/** So many places of ring and hole are compared for each shift. */
const OF_RING = 400, OF_HOLE = 256;
/** Measured on shop photos, in steps of 255 as stored: a copy fits up to this difference, and up to this score. */
const FITS = 7.5, SCORE = 11.5;
/** Or its slow light does, over a bell of 3.5 pixels, by 4: strong grain never lies on other grain, and need not. */
const BELL = 3.5, DRIFT = 4;
/** What light may add to all of a copy, and to one place at its rim. More is another thing. */
const MOST_LIGHT = 36, MOST_AT_RIM = 22;
/** So many strong differences within two pixels of the rim are a line or an edge that would break off; strong is past 3 sigma, which is 4.5 medians. */
const BROKEN = 5, OF_MEDIAN = 4.5;
/** Over-relaxation, and its rounds for a small and a large hole. */
const OMEGA = 1.85, ROUNDS = 180, FEWER = 70, LARGE = 40_000;

export type Filled = { readonly ok: true; readonly picture: Pixels; /** What may have changed. */ readonly box: Box } | { readonly ok: false; readonly say: string };
type Rgb = [number, number, number];
interface Ground {
  readonly width: number; readonly height: number; readonly data: Pixels['data']; readonly light: Float32Array;
  /** 1 where nothing is copied from. */
  readonly blocked: Uint8Array;
  /** 1 where the ground is not known yet, or is another thing's. */
  readonly unsure: Uint8Array;
}
interface Donor { readonly dx: number; readonly dy: number; readonly off: Rgb; readonly mae: number; readonly score: number }

const held = (value: number, most: number): number => Math.min(most, Math.max(-most, value));
/** An odd step, so that it does not fall into the columns of an even width. */
const thin = (all: readonly number[], most: number): readonly number[] => { const by = Math.ceil(all.length / most) | 1; return by > 1 ? all.filter((_, n) => n % by === 0) : all; };

/** `hole`: not 0 where the thing is. `keep`: not 0 where nothing may change, and nothing is copied from. Both in the photo's size. */
export function fillFromPhoto(photo: Pixels, hole: Uint8Array, keep?: Uint8Array): Filled {
  const count = photo.width * photo.height;
  if (hole.length !== count || (keep && keep.length !== count)) throw new RangeError('hole and keep need one byte for each pixel of the photo.');
  const marked = boxOf(hole, photo.width, 1);
  if (!marked) return { ok: false, say: 'Nothing is marked, so nothing can go.' };
  // The rim of a thing is half its own color.
  const rim = Math.max(2, Math.round(Math.max(photo.width, photo.height) / 2000));
  const area = within(wider(marked, rim + CELL + ROOM + RING), photo), part = cut(photo, area), { data, height, width } = part;
  const open = grown(cutCover(hole, photo.width, area).map((value) => (value ? 1 : 0)), width, height, rim), kept = keep && cutCover(keep, photo.width, area);
  const blocked = new Uint8Array(open.length), light = new Float32Array(open.length);
  let size = 0;
  for (let p = 0; p < open.length; p += 1) {
    if (kept?.[p]) open[p] = 0;
    size += open[p]!;
    blocked[p] = open[p] || kept?.[p] || data[p * 4 + 3]! < SOLID ? 1 : 0;
    light[p] = lumaAt(data, p * 4);
  }
  const all = boxOf(open, width, 1);
  if (!all) return { ok: false, say: 'All that is marked is to be kept.' };
  if (size > MOST) return { ok: false, say: 'It is too large: what lies behind it cannot be taken from the ground beside it.' };
  const ground: Ground = { width, height, data, light, blocked, unsure: blocked.slice() };
  const columns = Math.ceil((all.right - all.left) / CELL), rows = Math.ceil((all.bottom - all.top) / CELL);
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < columns; c += 1) {
    const mine: number[] = [], edge = (from: number, to: number, n: number, many: number): number => from + Math.round((to - from) * n / many);
    let left = width, top = height, right = 0, bottom = 0;
    for (let y = edge(all.top, all.bottom, r, rows); y < edge(all.top, all.bottom, r + 1, rows); y += 1) for (let x = edge(all.left, all.right, c, columns); x < edge(all.left, all.right, c + 1, columns); x += 1) {
      if (!open[y * width + x]) continue;
      mine.push(y * width + x);
      left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
    }
    if (mine.length && !fillCell(ground, { left, top, right, bottom }, mine)) return { ok: false, say: `No other part of the photo goes on as the ground around [${[left + area.left, top + area.top, right + area.left, bottom + area.top].join(', ')}] does.` };
  }
  const out = photo.data.slice();
  for (let y = 0; y < height; y += 1) out.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + area.top) * photo.width + area.left) * 4);
  return { ok: true, picture: { width: photo.width, height: photo.height, data: out }, box: { left: all.left + area.left, top: all.top + area.top, right: all.right + area.left, bottom: all.bottom + area.top } };
}

function fillCell(ground: Ground, cell: Box, mine: readonly number[]): boolean {
  const { data, light, unsure, width } = ground, ring = ringOf(ground, cell, mine);
  if (ring.length < 8) return false;
  for (const donor of donorsFor(ground, cell, mine, ring)) {
    const lit = lightOver(ground, cell, mine, ring, donor);
    if (!lit) continue;
    const by = donor.dy * width + donor.dx;
    mine.forEach((p, n) => { for (let c = 0; c < 3; c += 1) data[p * 4 + c] = data[(p + by) * 4 + c]! + donor.off[c]! + lit[n * 3 + c]!; });
    for (const p of mine) { unsure[p] = 0; light[p] = lumaAt(data, p * 4); }
    return true;
  }
  return false;
}

/** The known ground around a cell; not right beside what is unsure, whose color would stand in its slope. */
function ringOf({ height, unsure, width }: Ground, cell: Box, mine: readonly number[]): number[] {
  const near = within(wider(cell, RING), { width, height }), across = near.right - near.left, down = near.bottom - near.top, own = new Uint8Array(across * down), ring: number[] = [];
  for (const p of mine) own[(Math.floor(p / width) - near.top) * across + p % width - near.left] = 1;
  away((q) => own[q] === 1, across, down, RING + 1).forEach((far, q) => {
    const x = near.left + q % across, y = near.top + Math.floor(q / across), p = y * width + x;
    if (far > 0 && far <= RING && x > 0 && y > 0 && x < width - 1 && y < height - 1 && !unsure[p] && !unsure[p - 1] && !unsure[p + 1] && !unsure[p - width] && !unsure[p + width]) ring.push(p);
  });
  return ring;
}

/** The shifts under which the photo looks most like the ring, the best first. */
function donorsFor({ blocked, data, height, light, width }: Ground, cell: Box, mine: readonly number[], ring: readonly number[]): Donor[] {
  const some = thin(ring, OF_RING), inner = thin(mine, OF_HOLE), xs = some.map((p) => p % width), ys = some.map((p) => Math.floor(p / width));
  const values = [0, 1, 2].map((c) => ring.map((p) => data[p * 4 + c]!).sort((a, b) => a - b)), at = (list: readonly number[], share: number): number => list[Math.floor((list.length - 1) * share)]!;
  // On quiet ground a copy with a color in it that the ring does not have brings another thing along.
  const spread = Math.max(...values.map((list) => at(list, 0.85) - at(list, 0.15))), room = Math.max(8, spread * 0.25), low = values.map((list) => list[0]! - room), high = values.map((list) => list.at(-1)! + room), foreign = spread <= 20 ? Math.max(18, spread * 0.9) : Infinity;
  const judge = (dx: number, dy: number): Donor | null => {
    if (cell.left + dx < 0 || cell.top + dy < 0 || cell.right + dx > width || cell.bottom + dy > height) return null;
    const by = dy * width + dx, off: Rgb = [0, 0, 0], isThere = (n: number): boolean => { const x = xs[n]! + dx, y = ys[n]! + dy; return x > 0 && y > 0 && x < width - 1 && y < height - 1 && !blocked[some[n]! + by]; };
    for (const p of inner) if (blocked[p + by]) return null;
    let count = 0;
    for (let n = 0; n < some.length; n += 1) if (isThere(n)) { const p = some[n]! * 4, q = p + by * 4; count += 1; for (let c = 0; c < 3; c += 1) off[c]! += data[p + c]! - data[q + c]!; }
    if (count < Math.max(6, some.length * 0.25)) return null;
    for (let c = 0; c < 3; c += 1) off[c] = held(off[c]! / count, MOST_LIGHT);
    let excess = 0, apart = 0, slope = 0;
    for (const p of inner) {
      let most = 0;
      for (let c = 0; c < 3; c += 1) { const value = data[(p + by) * 4 + c]! + off[c]!; most = Math.max(most, low[c]! - value, value - high[c]!); }
      if (most > foreign) return null;
      excess += most;
    }
    for (let n = 0; n < some.length; n += 1) if (isThere(n)) {
      const p = some[n]!, q = p + by;
      for (let c = 0; c < 3; c += 1) apart += Math.abs(data[p * 4 + c]! - data[q * 4 + c]! - off[c]!);
      slope += (Math.abs(light[p + 1]! - light[p - 1]! - light[q + 1]! + light[q - 1]!) + Math.abs(light[p + width]! - light[p - width]! - light[q + width]! + light[q - width]!)) / 2;
    }
    const mae = apart / count / 3;
    return { dx, dy, off, mae, score: mae + 0.7 * slope / count / 2 + 2 * excess / inner.length + 0.08 * (Math.abs(off[0]) + Math.abs(off[1]) + Math.abs(off[2])) / 3 };
  };
  const reach = Math.max(cell.right - cell.left, cell.bottom - cell.top) + ROOM + RING, step = Math.ceil(2 * reach / STEPS), tried = new Set<number>(), found: Donor[] = [];
  const look = (dx: number, dy: number): void => { const key = dy * 65_536 + dx; if (tried.has(key)) return; tried.add(key); const one = judge(dx, dy); if (one) found.push(one); };
  const best = (): Donor[] => {
    const out: Donor[] = [];
    found.sort((a, b) => a.score - b.score);
    for (const one of found) { if (mine.every((p) => !blocked[p + one.dy * width + one.dx])) out.push(one); if (out.length === BEST) break; }
    return out;
  };
  for (let dy = -reach; dy <= reach; dy += step) for (let dx = -reach; dx <= reach; dx += step) look(dx, dy);
  // Straight along and straight down each pixel counts: a groove, a seam or a shelf edge fits there only.
  for (let by = -reach; by <= reach; by += 1) { look(by, 0); look(0, by); }
  for (const { dx, dy } of best()) for (let v = 1 - step; v < step; v += 1) for (let u = 1 - step; u < step; u += 1) look(dx + u, dy + v);
  return best();
}

const REACH = Math.ceil(BELL * 3), WIDE = REACH * 2 + 1;
const WEIGHTS = Float32Array.from({ length: WIDE * WIDE }, (_, n) => Math.exp(-((n % WIDE - REACH) ** 2 + (Math.floor(n / WIDE) - REACH) ** 2) / (2 * BELL * BELL)));

/** For each pixel of the cell what its light adds to the copy; null when the copy does not go on into the ring. */
function lightOver({ blocked, data, height, unsure, width }: Ground, cell: Box, mine: readonly number[], ring: readonly number[], { dx, dy, mae, off, score }: Donor): Float32Array | null {
  const by = dy * width + dx, isBoth = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && x + dx >= 0 && y + dy >= 0 && x + dx < width && y + dy < height && !unsure[y * width + x] && !blocked[y * width + x + by];
  const gap = (p: number, c: number): number => data[p * 4 + c]! - data[(p + by) * 4 + c]! - off[c]!, most = (p: number): number => Math.max(Math.abs(gap(p, 0)), Math.abs(gap(p, 1)), Math.abs(gap(p, 2)));
  const gaps = thin(ring, OF_RING).filter((p) => isBoth(p % width, Math.floor(p / width))).map(most).sort((a, b) => a - b), strong = Math.max(MOST_AT_RIM, OF_MEDIAN * (gaps[gaps.length >> 1] ?? 0));
  // One more on each side of the cell: 1 is hole, 2 is known.
  const across = cell.right - cell.left + 2, state = new Uint8Array(across * (cell.bottom - cell.top + 2)), of = new Float32Array(state.length * 3), places = mine.map((p) => (Math.floor(p / width) - cell.top + 1) * across + p % width - cell.left + 1);
  for (const at of places) state[at] = 1;
  let anchors = 0, drift = 0;
  for (const place of places) for (const at of [place - 1, place + 1, place - across, place + across]) {
    const x = at % across + cell.left - 1, y = Math.floor(at / across) + cell.top - 1;
    if (state[at] || !isBoth(x, y)) continue;
    let all = 0, broken = 0;
    const sum: Rgb = [0, 0, 0];
    for (let v = -REACH; v <= REACH; v += 1) for (let u = -REACH; u <= REACH; u += 1) {
      if (!isBoth(x + u, y + v)) continue;
      const p = (y + v) * width + x + u, weight = WEIGHTS[(v + REACH) * WIDE + u + REACH]!;
      all += weight;
      for (let c = 0; c < 3; c += 1) sum[c]! += gap(p, c) * weight;
      if (Math.abs(u) <= 2 && Math.abs(v) <= 2 && most(p) > strong) broken += 1;
    }
    if (broken >= BROKEN) return null;
    state[at] = 2; anchors += 1;
    for (let c = 0; c < 3; c += 1) { drift += Math.abs(sum[c]! / all) / 3; of[at * 3 + c] = held(sum[c]! / all, MOST_AT_RIM); }
  }
  if (!anchors || (drift / anchors > DRIFT && (mae > FITS || score > SCORE))) return null;
  const row = across * 3, links = places.map((at) => Number(state[at - 1]! > 0) + Number(state[at + 1]! > 0) + Number(state[at - across]! > 0) + Number(state[at + across]! > 0));
  for (let round = places.length > LARGE ? FEWER : ROUNDS; round > 0; round -= 1) for (let n = 0; n < places.length; n += 1) {
    if (!links[n]) continue;
    for (let c = 0; c < 3; c += 1) { const i = places[n]! * 3 + c; of[i]! += OMEGA * ((of[i - 3]! + of[i + 3]! + of[i - row]! + of[i + row]!) / links[n]! - of[i]!); }
  }
  return Float32Array.from({ length: places.length * 3 }, (_, i) => of[places[Math.floor(i / 3)]! * 3 + i % 3]!);
}
