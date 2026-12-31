/** What an eye at full size sees of a filled place, in words: a small model that looks at a small picture does not notice a faint patch. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { toldPlace } from '@/lib/automation/programBox/seenUnit';

import { surfaceOf } from './lightBack';

/** Places are found on so many cells at the long side of the photo; each and the ground around it are then read in so many, so much around it, in shares of its length. */
const PLACES = 160, CELLS = 72, AROUND = 0.5;
/** Smaller places are left alone, and no more than so many are told. */
const LEAST = 10, MOST = 4;
/** So much darker or lighter shows, in shares of the light there, and by so many times what the ground varies. */
const SHOWS = 0.025, TIMES = 1.5;
/** With so much less grain than the ground beside it a place looks wiped; and ground with less than that, of 255, has none. */
const WIPED = 0.55, GRAIN = 1.2;
/** A piece of the thing left standing: it ran on over the rim of the place, with no more of a step than the first, and now it breaks off there with more than the second, in steps of a logarithm; along so many pixels, in shares of the place's length and at least. */
const RAN_ON = 0.12, BREAKS = 0.4, ALONG = 0.012, LEAST_ALONG = 8;

/** A rest of the shadow, or of the thing's own dark rim, just outside of the place: read so many pixels out of it, it is that much darker, in steps of a logarithm, than the place and than what lies farther out, along such a share of the rim and in so many stretches of it at least. */
const JUST_OUT = 3, DARKER = 0.07, AROUND_IT = 0.13, STRETCHES = 5;
/** Farther out lies the same ground as in the place: in each color no more than that apart. Between the place and a thing that stays it may be dark. */
const SAME = 0.12;

type Place = readonly [number, number, number, number];
const middleOf = (all: number[]): number => all.sort((one, other) => one - other)[all.length >> 1] ?? 0;

/** The light of each value, as a logarithm. */
const LOG = Float64Array.from({ length: 256 }, (_, value) => Math.log(value + 2));
/** Whether two pictures differ at a pixel in one of the three colors; four values are held against each other at once. */
type Changed = (p: number) => boolean;
function changedIn({ data: one }: Pixels, { data: other }: Pixels): Changed {
  if (one.byteOffset % 4 || other.byteOffset % 4) return (p) => one[p * 4] !== other[p * 4] || one[p * 4 + 1] !== other[p * 4 + 1] || one[p * 4 + 2] !== other[p * 4 + 2];
  const a = new Uint32Array(one.buffer, one.byteOffset, one.length >> 2), b = new Uint32Array(other.buffer, other.byteOffset, other.length >> 2), colors = new Uint32Array(new Uint8Array([255, 255, 255, 0]).buffer)[0]!;
  return (p) => ((a[p]! ^ b[p]!) & colors) !== 0;
}

/** A place that shows: `share` lighter, below 0 darker, than the ground around it; `grain`: what it has of the ground's own; `piece`: where something is cut off at its rim. */
export interface Patch { readonly place: Place; readonly share: number | null; readonly grain: number | null; readonly piece: Place | null; /** Around how much of it a dark rim still stands. */ readonly rim: number | null }

/** What shows where `after` differs from `before`, a line for each place; nothing where all is well. */
export const patchesTold = (before: Pixels, after: Pixels): string[] => patchesIn(before, after).map(toldOf);
function toldOf({ grain, piece, place, rim, share }: Patch): string {
  const says: string[] = [];
  if (share !== null) says.push(`is ${Math.abs(share * 100).toFixed(0)} % ${share < 0 ? 'darker' : 'lighter'} than the ground around it`);
  if (grain !== null) says.push(`has only ${(grain * 100).toFixed(0)} % of its grain, so it looks smooth`);
  if (piece) says.push(`cuts something off at ${toldPlace(piece, null, 'own')}: if that is a piece of what goes, it belongs inside`);
  if (rim !== null) says.push(`has a dark edge left around ${(rim * 100).toFixed(0)} % of it: a rest of the shadow of what went, so mark that shadow too`);
  return `the place ${toldPlace(place, null, 'own')} ${says.join(', and ')}`;
}
export function patchesIn(before: Pixels, after: Pixels): Patch[] {
  const { height, width } = before, by = Math.max(4, Math.ceil(Math.max(width, height) / PLACES)), wide = Math.ceil(width / by), cells = new Uint8Array(wide * Math.ceil(height / by)), isChanged = changedIn(before, after);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0, q = Math.floor(y / by) * wide; x < width; x += by, q += 1) { const end = p + Math.min(by, width - x); if (cells[q]) p = end; else for (; p < end; p += 1) if (isChanged(p)) cells[q] = 1; }
  return [...labelComponents(cells, wide, cells.length / wide).components].sort((one, other) => other.pixels - one.pixels).slice(0, MOST).flatMap(({ box }) => {
    const place: Place = [box.x * by, box.y * by, Math.min(width, (box.x + box.width) * by), Math.min(height, (box.y + box.height) * by)], patch = place[2] - place[0] < LEAST || place[3] - place[1] < LEAST ? null : patchAt(before, after, place, isChanged);
    return patch ? [patch] : [];
  });
}

function patchAt(before: Pixels, after: Pixels, [left, top, right, bottom]: Place, isChanged: Changed): Patch | null {
  const { height, width } = before, room = Math.round(Math.max(right - left, bottom - top) * AROUND) + LEAST, l = Math.max(0, left - room), t = Math.max(0, top - room), r = Math.min(width, right + room), b = Math.min(height, bottom + room), by = Math.max(1, Math.ceil(Math.max(r - l, b - t) / CELLS)), wide = Math.floor((r - l) / by), size = wide * Math.floor((b - t) / by);
  const now = new Float32Array(size * 3), inside = new Uint8Array(size), open = new Uint8Array(size), changed = new Uint32Array(size), fine = [0, 0], count = [0, 0], shares = LOG.map((one) => one / by / by), { data } = after;
  const sumAt = (p: number): number => data[p * 4]! + data[p * 4 + 1]! + data[p * 4 + 2]!;
  for (let y = t, end = t + size / wide * by; y < end; y += 1) for (let i = 0, q = Math.floor((y - t) / by) * wide, p = y * width + l, x = l; i < wide; i += 1, q += 1) for (let u = 0; u < by; u += 1, p += 1, x += 1) {
    const is = isChanged(p) ? 1 : 0, at = p * 4, to = q * 3;
    changed[q]! += is;
    now[to]! += shares[data[at]!]!; now[to + 1]! += shares[data[at + 1]!]!; now[to + 2]! += shares[data[at + 2]!]!;
    if (x > 0 && y > 0 && x < width - 1 && y < height - 1) { fine[is]! += Math.min(12, Math.abs(4 * sumAt(p) - sumAt(p - 1) - sumAt(p + 1) - sumAt(p - width) - sumAt(p + width)) / 12); count[is]! += 1; }
  }
  for (let q = 0; q < size; q += 1) if (changed[q]! > by * by * 0.9) inside[q] = 1; else if (!changed[q]) open[q] = 1;
  const { off, spread } = surfaceOf(now, open, wide, size / wide), all = [...open.keys()], filled = all.filter((q) => inside[q]), ground = all.filter((q) => open[q]), light = (q: number): number => (now[q * 3]! + now[q * 3 + 1]! + now[q * 3 + 2]!) / 3;
  if (filled.length < 12 || ground.length < 40 || !count[0] || !count[1]) return null;
  // Two readings, and the one that says less: beside a dark thing or on folds the one light through all is far off.
  const one = middleOf(filled.map(off)), other = middleOf(filled.map(light)) - middleOf(ground.map(light)), least = Math.sign(one) === Math.sign(other) ? Math.sign(one) * Math.min(Math.abs(one), Math.abs(other)) : 0, share = Math.exp(least) - 1;
  const grain = [fine[0]! / count[0], fine[1]! / count[1]] as const, piece = brokenAt(before, after, [left, top, right, bottom], [l, t, r, b], isChanged), isLit = Math.abs(share) > Math.max(SHOWS, TIMES * spread), rimLeft = rimAt(after, [left, top, right, bottom], isChanged), isWiped = grain[0] > GRAIN && grain[1] < WIPED * grain[0];
  return isLit || isWiped || piece || rimLeft !== null ? { place: [left, top, right, bottom], share: isLit ? share : null, grain: isWiped ? grain[1] / grain[0] : null, piece, rim: rimLeft } : null;
}

/** Along how much of its rim something dark stands between the place and the ground farther out; null where hardly any does. */
function rimAt({ data, height, width }: Pixels, [left, top, right, bottom]: Place, isChanged: Changed): number | null {
  const long = Math.max(right - left, bottom - top), by = Math.max(4, Math.round(long / 40)), wide = Math.ceil((right - left) / by) + 2, size = wide * (Math.ceil((bottom - top) / by) + 2), sums = new Float32Array(size * 4 * 3), many = new Uint16Array(size * 4), outs = [0.06, 0.12, 0.2].map((share) => JUST_OUT + Math.max(4, Math.round(share * long)));
  const light = (p: number): number => (LOG[data[p * 4]!]! + LOG[data[p * 4 + 1]!]! * 2 + LOG[data[p * 4 + 2]!]!) / 4;
  for (let y = Math.max(1, top); y < Math.min(height - 1, bottom); y += 1) for (let x = Math.max(1, left); x < Math.min(width - 1, right); x += 1) {
    const p = y * width + x;
    if (!isChanged(p)) continue;
    for (const [way, [u, v]] of ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).entries()) {
      const at = (by: number): number => (x + u * by >= 0 && x + u * by < width && y + v * by >= 0 && y + v * by < height ? p + by * (u + v * width) : -1), near = at(JUST_OUT), inner = at(-JUST_OUT);
      // Single pixels that came out as they were are no rim.
      if (isChanged(p + u + v * width) || near < 0 || inner < 0 || isChanged(near) || !isChanged(inner)) continue;
      const dim = light(near), far = outs.map(at).filter((to) => to >= 0 && !isChanged(to) && [0, 1, 2].every((c) => Math.abs(LOG[data[to * 4 + c]!]! - LOG[data[inner * 4 + c]!]!) < SAME)), cell = ((Math.floor((y - top) / by) + 1) * wide + Math.floor((x - left) / by) + 1) * 4 + way;
      many[cell]! += 1;
      if (!far.length) continue;
      sums[cell * 3]! += light(inner) - dim; sums[cell * 3 + 1]! += Math.max(...far.map(light)) - dim; sums[cell * 3 + 2]! += Math.min(...far.map(light)) - dim;
    }
  }
  // Rough ground has dark spots there, and as many light ones: only what is more than those counts.
  let all = 0, dark = 0;
  for (let cell = 0; cell < many.length; cell += 1) if (many[cell]! >= 3) { const [inner, most, least] = [0, 1, 2].map((n) => sums[cell * 3 + n]! / many[cell]!) as [number, number, number]; all += 1; if (inner > DARKER && most > DARKER) dark += 1; else if (inner < -DARKER && least < -DARKER) dark -= 1; }
  return dark >= STRETCHES && dark >= AROUND_IT * all ? dark / all : null;
}

/** Where a thing that ran on over the rim breaks off now. */
function brokenAt(before: Pixels, after: Pixels, [left, top, right, bottom]: Place, [l, t, r, b]: Place, isChanged: Changed): Place | null {
  const { width } = before, by = Math.max(4, Math.round(Math.max(right - left, bottom - top) / 40)), wide = Math.ceil((r - l) / by), cells = new Uint16Array(wide * Math.ceil((b - t) / by));
  const step = ({ data }: Pixels, p: number, q: number): number => Math.max(...[0, 1, 2].map((c) => Math.abs(Math.log((data[p * 4 + c]! + 8) / (data[q * 4 + c]! + 8)))));
  for (let y = t + 2; y < b - 3; y += 1) for (let x = l + 2; x < r - 3; x += 1) for (let way = 0; way < 2; way += 1) {
    const p = y * width + x, on = way ? width : 1;
    if (isChanged(p) === isChanged(p + on)) continue;
    // Two pixels to each side: a filling runs out softly over the rim itself.
    if (step(before, p - on, p + on * 2) < RAN_ON && step(after, p - on, p + on * 2) > BREAKS) cells[Math.floor((y - t) / by) * wide + Math.floor((x - l) / by)]! += 1;
  }
  const { components, labels } = labelComponents(Uint8Array.from(cells, (many) => Number(many > 0)), wide, cells.length / wide), counts = new Uint32Array(components.length + 1);
  cells.forEach((many, q) => { counts[labels[q]!]! += many; });
  const most = components.reduce<(typeof components)[number] | null>((best, one) => (!best || counts[one.id]! > counts[best.id]! ? one : best), null);
  if (!most || counts[most.id]! < Math.max(LEAST_ALONG, ALONG * Math.max(right - left, bottom - top))) return null;
  const { box } = most;
  return [l + box.x * by, t + box.y * by, Math.min(r, l + (box.x + box.width) * by), Math.min(b, t + (box.y + box.height) * by)];
}
