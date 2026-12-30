/**
 * A hole in an even ground: a mug, a table top, a wall. Pieces of the ground set side by side show there as smudges, for the light
 * changes a little from one to the next. So the light runs through from edge to edge, and only the grain is taken from beside it.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';

import { stepsFrom } from './clearMark';
import { blurred } from './softSeam';

/** So many pixels from the hole the ground is asked; right at it, it still has some of what goes. */
const RING = 28, RIM = 3;
/** The light is told over so many pixels each way, and what is left is grain. */
const SOFT = 5;
/** Even is a ground whose grain stays below this, of 255, nearly everywhere, and whose light changes no faster than that over so many pixels. */
const GRAIN = 9, STEP = 9, OVER = 10, NEARLY = 0.95;
/** Told for a ground this light; on a darker one less shows, down to this share. */
const LIGHT = 150, DARK = 0.2;
/** The light is worked out on so many cells at the long side, in so many rounds. */
const CELLS = 150, ROUNDS = 500, FASTER = 1.9;
/** Grain is taken over in pieces of so many pixels. */
const PIECE = 8;

const atShare = (list: number[], share: number): number => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * share)] ?? Infinity;

/** `image` with its hole filled that way; null where the ground around is not even. */
export function evenFill(image: Pixels, roles: Uint8Array): Uint8ClampedArray<ArrayBuffer> | null {
  const { data, height, width } = image, size = width * height, hole = Uint8Array.from(roles, (role) => Number(role === FILL_HOLE)), far = stepsFrom(hole, width, height, RING), isKnown = (p: number): boolean => roles[p] === FILL_KNOWN && far[p]! > RIM;
  const sums = new Float32Array(size * 4);
  for (let p = 0; p < size; p += 1) if (isKnown(p)) { for (let c = 0; c < 3; c += 1) sums[p * 4 + c] = data[p * 4 + c]!; sums[p * 4 + 3] = 1; }
  const mean = blurred(sums, width, height, SOFT), light = (p: number, c: number): number => mean[p * 4 + c]! / mean[p * 4 + 3]!, ring: number[] = [];
  for (let p = 0; p < size; p += 3) if (isKnown(p) && far[p] !== 255) ring.push(p);
  if (ring.length < 200) return null;
  const grain = ring.map((p) => Math.max(...[0, 1, 2].map((c) => Math.abs(data[p * 4 + c]! - light(p, c))))), steps = ring.flatMap((p) => [p + OVER, p + OVER * width].filter((to) => to < size && isKnown(to)).map((to) => Math.max(...[0, 1, 2].map((c) => Math.abs(light(to, c) - light(p, c))))));
  const shows = Math.min(1, Math.max(DARK, ring.reduce((sum, p) => sum + Math.max(light(p, 0), light(p, 1), light(p, 2)), 0) / ring.length / LIGHT));
  if (atShare(grain, NEARLY) > GRAIN * shows || atShare(steps, NEARLY) > STEP * shows) return null;
  // The light, from edge to edge.
  const by = Math.max(1, Math.ceil(Math.max(width, height) / CELLS)), wide = Math.ceil(width / by), high = Math.ceil(height / by), cells = new Float32Array(wide * high * 3), count = new Float32Array(wide * high), isOpen = new Uint8Array(wide * high), cellOf = (p: number): number => Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by);
  for (let p = 0; p < size; p += 1) { const at = cellOf(p); if (isKnown(p)) { count[at]! += 1; for (let c = 0; c < 3; c += 1) cells[at * 3 + c]! += data[p * 4 + c]!; } else if (hole[p] || (roles[p] === FILL_KNOWN && far[p]! <= RIM)) isOpen[at] = 1; }
  const usual = [0, 1, 2].map((c) => ring.reduce((sum, p) => sum + data[p * 4 + c]!, 0) / ring.length);
  for (let at = 0; at < count.length; at += 1) for (let c = 0; c < 3; c += 1) cells[at * 3 + c] = count[at] ? cells[at * 3 + c]! / count[at]! : usual[c]!;
  const open = [...isOpen.keys()].filter((at) => isOpen[at] && !count[at]), ways = open.map((at) => { const x = at % wide, y = (at - x) / wide; return [x ? at - 1 : -1, x < wide - 1 ? at + 1 : -1, y ? at - wide : -1, y < high - 1 ? at + wide : -1].filter((to) => to >= 0 && (count[to] || isOpen[to])); });
  if (open.length && !ways.some((all) => all.some((to) => count[to]))) return null;
  for (let round = 0; round < ROUNDS; round += 1) for (let n = 0; n < open.length; n += 1) { const at = open[n]!, all = ways[n]!; if (all.length) for (let c = 0; c < 3; c += 1) { let sum = 0; for (const to of all) sum += cells[to * 3 + c]!; cells[at * 3 + c]! += FASTER * (sum / all.length - cells[at * 3 + c]!); } }
  // The grain, in pieces that lie whole on the ground.
  const from = ring.filter((p) => p % width + PIECE < width && p + PIECE * width < size && isKnown(p + PIECE - 1) && isKnown(p + (PIECE - 1) * width) && isKnown(p + (PIECE - 1) * (width + 1))), out = data.slice() as Uint8ClampedArray<ArrayBuffer>;
  let turn = 7;
  const next = (): number => (turn = (turn * 1103515245 + 12345) % 2147483648) / 2147483648, taken = Array.from({ length: Math.ceil(width / PIECE) * Math.ceil(height / PIECE) }, () => from[Math.floor(next() * from.length)] ?? -1), across = Math.ceil(width / PIECE);
  for (let p = 0; p < size; p += 1) if (hole[p]) {
    const x = p % width, y = (p - x) / width, u = Math.max(0, Math.min(wide - 1, (x + 0.5) / by - 0.5)), v = Math.max(0, Math.min(high - 1, (y + 0.5) / by - 0.5)), l = Math.floor(u), t = Math.floor(v), start = taken[Math.floor(y / PIECE) * across + Math.floor(x / PIECE)]!, q = start < 0 ? -1 : start + (y % PIECE) * width + x % PIECE;
    const corners = [[l, t, (1 - u + l) * (1 - v + t)], [l + 1, t, (u - l) * (1 - v + t)], [l, t + 1, (1 - u + l) * (v - t)], [l + 1, t + 1, (u - l) * (v - t)]].flatMap(([a, b, share]) => { const at = b! * wide + a!; return a! < wide && b! < high && share! > 0 && (count[at] || isOpen[at]) ? [[at, share!] as const] : []; }), whole = corners.reduce((sum, [, share]) => sum + share, 0);
    for (let c = 0; c < 3; c += 1) out[p * 4 + c] = Math.round((whole ? corners.reduce((sum, [at, share]) => sum + cells[at * 3 + c]! * share, 0) / whole : usual[c]!) + (q >= 0 && isKnown(q) ? data[q * 4 + c]! - light(q, c) : 0));
  }
  return out;
}
