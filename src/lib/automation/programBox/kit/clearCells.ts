/** A place of a photo in cells of some pixels each, the light of an even ground there, and its grain: what everything that takes a thing off such a ground reckons with. */
import type { Cells } from './crossed';
import type { Box, Picture } from './pictures';
import { solve, termsAt } from './things';

/** The place is searched at this size at most. */
export const EDGE = 600;
/** So far from the smooth light of the ground, of 255, begins a thing or a shadow; more where the ground is rough, and past the second it is no even ground. */
export const OFF = 4, UNEVEN = 10;
/** Of the pieces that grain is taken from the calm ones count, without the very calmest, which a gloss has wiped clean: the busy ones hold the edge of a shade, and that would stand as a block in the place. */
const CALM = [0.1, 0.5] as const;
/** The light is run through the place in so many cells at the long side. */
const COARSE = 75;
/** Of the pieces with grain so many are asked. */
const PIECES = 160;
/** Ends what is said where the ground is not even. */
export const NO_WAY = '`imagine` is the way here.';

export interface Small extends Cells { readonly by: number }

/** The mean of each square of `by` pixels. */
export function smaller({ data, width }: Picture, { bottom, left, right, top }: Box, by: number): Small {
  const wide = Math.floor((right - left) / by), high = Math.floor((bottom - top) / by), out = new Float32Array(wide * high * 3);
  // Each value counts for one pixel of the square, and all are added up one by one, as so small numbers are rounded.
  const share = Float64Array.from({ length: 256 }, (_, value) => value / (by * by));
  for (let y = 0; y < high * by; y += 1) for (let x = 0, from = ((y + top) * width + left) * 4, to = Math.floor(y / by) * wide * 3; x < wide; x += 1, to += 3) {
    let r = out[to]!, g = out[to + 1]!, b = out[to + 2]!;
    for (const end = from + by * 4; from < end; from += 4) { r = Math.fround(r + share[data[from]!]!); g = Math.fround(g + share[data[from + 1]!]!); b = Math.fround(b + share[data[from + 2]!]!); }
    out[to] = r; out[to + 1] = g; out[to + 2] = b;
  }
  return { width: wide, height: high, by, data: out };
}

/** All within `by` steps of what is marked. */
export function wider(marked: Uint8Array, width: number, height: number, by: number): Uint8Array {
  let now = marked;
  for (const stride of [1, width]) {
    const next = new Uint8Array(now.length), long = stride === 1 ? width : height, lines = stride === 1 ? height : width;
    for (let line = 0; line < lines; line += 1) { const start = line * (stride === 1 ? width : 1); let last = -Infinity; for (let i = 0; i < long; i += 1) { if (now[start + i * stride]) last = i; if (i - last <= by) next[start + i * stride] = 1; } last = Infinity; for (let i = long - 1; i >= 0; i -= 1) { if (now[start + i * stride]) last = i; if (last - i <= by) next[start + i * stride] = 1; } }
    now = next;
  }
  return now;
}

/** One smooth light through all that is ground, as far as `isBeside` says where to look; what lies far off it is left out, and it is laid again. */
export function lightOf({ data, height, width }: Small, isBeside: (x: number, y: number) => boolean): { at: (x: number, y: number, c: number) => number; /** The same for every cell and color, in one go. */ all: () => Float32Array; usual: number } {
  const places: number[] = [], step = Math.max(1, Math.round(Math.sqrt(width * height / 8000)));
  for (let y = step >> 1; y < height; y += step) for (let x = step >> 1; x < width; x += step) if (isBeside(x, y)) places.push(y * width + x);
  if (places.length < 40) throw new Error(`clear: the box leaves too little of the photo to see the ground by. ${NO_WAY}`);
  const row = (at: number): number[] => termsAt(at % width / width, Math.floor(at / width) / height);
  // The ground is what most of the place shows: the usual color is the start, and nothing far from it bends the light.
  const middle = [0, 1, 2].map((c) => { const all = places.map((at) => data[at * 3 + c]!).sort((a, b) => a - b); return all[all.length >> 1]!; });
  let fits: Float64Array[] = middle.map((one) => Float64Array.from([one, 0, 0, 0, 0, 0])), reach = 40, usual = 0;
  const at = (x: number, y: number, c: number): number => { const terms = termsAt(x / width, y / height); let sum = 0; for (let i = 0; i < 6; i += 1) sum += terms[i]! * fits[c]![i]!; return sum; };
  for (let round = 0; round < 8; round += 1) {
    const offs = places.map((one) => Math.max(...[0, 1, 2].map((c) => Math.abs(data[one * 3 + c]! - at(one % width, Math.floor(one / width), c))))), kept = places.filter((_, n) => offs[n]! <= reach);
    if (kept.length < 40) break;
    const rows = kept.map(row);
    fits = [0, 1, 2].map((c) => solve(rows, kept.map((one) => data[one * 3 + c]!)));
    usual = offs.filter((one) => one <= reach).sort((a, b) => a - b)[kept.length >> 1]!;
    reach = Math.max(OFF, Math.min(reach * 0.7, usual * 4));
  }
  const all = (): Float32Array => {
    const out = new Float32Array(width * height * 3);
    for (let y = 0, n = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const terms = termsAt(x / width, y / height); for (let c = 0; c < 3; c += 1, n += 1) { const fit = fits[c]!; let sum = 0; for (let i = 0; i < 6; i += 1) sum += terms[i]! * fit[i]!; out[n] = sum; } }
    return out;
  };
  return { all, at, usual };
}

/** In which cell of the place a pixel of the photo lies; -1 outside. */
export const cellIn = ({ width }: Picture, { left, top }: Box, { by, height: high, width: wide }: { readonly by: number; readonly height: number; readonly width: number }) => (p: number): number => { const x = Math.floor((p % width - left) / by), y = Math.floor((Math.floor(p / width) - top) / by); return x < 0 || y < 0 || x >= wide || y >= high ? -1 : y * wide + x; };

/** The light in a piece: the mean of each of its cells, so large that grain is none of it. */
const CELLS = 4;
function meansOf(data: Picture['data'], width: number, [left, top]: readonly [number, number], long: number): Float32Array {
  const means = new Float32Array(CELLS * CELLS * 3), many = new Uint32Array(CELLS * CELLS);
  for (let v = 0; v < long; v += 1) for (let u = 0; u < long; u += 1) { const cell = Math.floor(v / long * CELLS) * CELLS + Math.floor(u / long * CELLS), at = ((top + v) * width + left + u) * 4; many[cell]! += 1; for (let c = 0; c < 3; c += 1) means[cell * 3 + c]! += data[at + c]!; }
  return means.map((sum, n) => sum / Math.max(1, many[Math.floor(n / 3)]!));
}
/** Between the middles of the cells, and on past the last ones as it goes there. */
function between(means: Float32Array, u: number, v: number, c: number): number {
  const i = Math.min(CELLS - 2, Math.max(0, Math.floor(u))), j = Math.min(CELLS - 2, Math.max(0, Math.floor(v))), a = u - i, b = v - j, get = (x: number, y: number): number => means[(y * CELLS + x) * 3 + c]!;
  return (get(i, j) * (1 - a) + get(i + 1, j) * a) * (1 - b) + (get(i, j + 1) * (1 - a) + get(i + 1, j + 1) * a) * b;
}
/** How far the light in a piece goes up and down, slopes and all. */
function unrest(data: Picture['data'], width: number, place: readonly [number, number], long: number): number {
  const means = meansOf(data, width, place, long), all = [0, 1, 2].map((c) => means.filter((_, n) => n % 3 === c));
  return Math.max(...all.map((one) => Math.max(...one) - Math.min(...one)));
}

/** The light of the bare places around, run through all that is open from edge to edge: on a round mug as on a table. First in large cells, then in these, for the edge itself. */
export function runThrough({ data, height, width }: Small, isBare: (at: number) => boolean, isOpen: (at: number) => boolean, /** So many cells on it has run out to a third; without one it runs as far as it is open. */ fades = Infinity): Float32Array {
  const out = data.slice(), by = Math.max(1, Math.ceil(Math.max(width, height) / COARSE)), wide = Math.ceil(width / by), high = Math.ceil(height / by), cells = new Float32Array(wide * high * 3), bare = new Uint32Array(wide * high), open = new Uint8Array(wide * high), usual = [0, 0, 0];
  let all = 0;
  for (let at = 0; at < width * height; at += 1) { const cell = Math.floor(Math.floor(at / width) / by) * wide + Math.floor(at % width / by); if (isBare(at)) { bare[cell]! += 1; all += 1; for (let c = 0; c < 3; c += 1) { cells[cell * 3 + c]! += data[at * 3 + c]!; usual[c]! += data[at * 3 + c]!; } } else if (isOpen(at)) open[cell] = 1; }
  for (let cell = 0; cell < bare.length; cell += 1) for (let c = 0; c < 3; c += 1) cells[cell * 3 + c] = bare[cell] ? cells[cell * 3 + c]! / bare[cell]! : usual[c]! / Math.max(1, all);
  const settle = (of: Float32Array, long: number, places: readonly number[], isAny: (at: number) => boolean, rounds: number, faster: number, holds: number): void => {
    const beside = places.map((at) => [at % long ? at - 1 : -1, at % long < long - 1 ? at + 1 : -1, at - long, at + long].filter((to) => to >= 0 && to * 3 < of.length && isAny(to)));
    for (let round = 0; round < rounds; round += 1) places.forEach((at, n) => { const near = beside[n]!; if (near.length) for (let c = 0; c < 3; c += 1) { let sum = 0; for (const to of near) sum += of[to * 3 + c]!; of[at * 3 + c]! += faster * (sum / near.length * holds - of[at * 3 + c]!); } });
  };
  settle(cells, wide, [...open.keys()].filter((cell) => open[cell] && !bare[cell]), (cell) => Boolean(bare[cell]! || open[cell]), 400, 1.85, 1 / (1 + (by / fades) ** 2 / 4));
  const places: number[] = [];
  for (let at = 0; at < width * height; at += 1) if (isOpen(at)) {
    places.push(at);
    const u = Math.max(0, Math.min(wide - 1, (at % width + 0.5) / by - 0.5)), v = Math.max(0, Math.min(high - 1, (Math.floor(at / width) + 0.5) / by - 0.5)), l = Math.floor(u), t = Math.floor(v);
    let share = 0; const sum = [0, 0, 0];
    for (const [x, y, part] of [[l, t, (1 - u + l) * (1 - v + t)], [l + 1, t, (u - l) * (1 - v + t)], [l, t + 1, (1 - u + l) * (v - t)], [l + 1, t + 1, (u - l) * (v - t)]] as const) { const cell = y * wide + x; if (part > 0 && (bare[cell] || open[cell])) { share += part; for (let c = 0; c < 3; c += 1) sum[c]! += part * cells[cell * 3 + c]!; } }
    for (let c = 0; c < 3; c += 1) out[at * 3 + c] = share ? sum[c]! / share : usual[c]! / Math.max(1, all);
  }
  settle(out, width, places, (at) => isBare(at) || isOpen(at), by * 6, 1, 1 / (1 + fades ** -2 / 4));
  return out;
}

/** The grain of bare places, in pieces laid over each other so that it stays as strong as it was. */
export function grainFrom({ data, width }: Picture, { bottom, left, right, top }: Box, by: number, isBare: (x: number, y: number) => boolean): Float32Array {
  const wide = right - left, high = bottom - top, out = new Float32Array(wide * high * 3), places: (readonly [number, number])[] = [];
  let long = Math.max(16, Math.round(Math.min(wide, high) / 6));
  for (; long >= 8; long = Math.floor(long / 1.5)) {
    const step = Math.max(2, long >> 2);
    for (let y = 0; y + long <= high; y += step) for (let x = 0; x + long <= wide; x += step) {
      let isAll = true;
      for (let v = 0; isAll && v <= long; v += by) for (let u = 0; isAll && u <= long; u += by) isAll = isBare(x + Math.min(u, long - 1), y + Math.min(v, long - 1));
      if (isAll) places.push([x + left, y + top]);
    }
    if (places.length >= 8 || long < 12) break;
    places.length = 0;
  }
  if (!places.length) return out;
  const some = places.filter((_, n) => n % Math.max(1, Math.ceil(places.length / PIECES)) === 0);
  const wild = some.map((place) => ({ place, by: unrest(data, width, place, long) })).sort((a, b) => a.by - b.by), from = Math.floor(wild.length * CALM[0]), calm = wild.slice(from, Math.max(from + 1, Math.ceil(wild.length * CALM[1]))).map(({ place }) => place);
  const lap = Math.floor(long / 3), step = long - lap, up = (at: number): number => (at < lap ? (at + 0.5) / lap : at >= step ? (long - at - 0.5) / lap : 1);
  let seed = 7;
  const next = (): number => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0; return ((seed ^ (seed >>> 13)) >>> 0) / 0x1_0000_0000; };
  for (let y = -lap; y < high; y += step) for (let x = -lap; x < wide; x += step) {
    const [fromX, fromY] = calm[Math.floor(next() * calm.length)]!, isTurned = next() < 0.5, means = meansOf(data, width, [fromX, fromY], long);
    // The light in the piece is taken out of it, also where it bends: what is left is grain.
    for (let v = 0; v < long; v += 1) for (let u = 0; u < long; u += 1) {
      const toX = x + u, toY = y + v;
      if (toX < 0 || toY < 0 || toX >= wide || toY >= high) continue;
      const share = Math.sqrt(up(u) * up(v)), fromU = isTurned ? long - 1 - u : u;
      for (let c = 0; c < 3; c += 1) out[(toY * wide + toX) * 3 + c]! += share * (data[((fromY + v) * width + fromX + fromU) * 4 + c]! - between(means, (fromU + 0.5) / long * CELLS - 0.5, (v + 0.5) / long * CELLS - 0.5, c));
    }
  }
  return out;
}
