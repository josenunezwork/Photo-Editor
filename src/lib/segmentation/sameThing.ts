import { THING_PLANE, hasCell } from './photoThings';

/**
 * Whether two outlines, in two photos, show the same thing. It answers "looks the same" and nothing more: it knows no
 * names, and people are left out before it is asked (sameThingLook.ts).
 *
 * Two numbers tell it: how much of the two pictures agrees in place and colour at once when one is laid on the other,
 * turned, mirrored or a little stretched; and how alike the finder's own map of the two is when it reads each alone on
 * grey, as large as it goes and with its light evened. Another light, another tint and another shape keep a thing from
 * being sure: a white cup in the dark and a grey one look alike.
 *
 * Pure; runs in the finder's worker.
 */

/** The finder's map of a picture: this many places a side, and this many numbers for each. */
const MAP = 64;
const PLACES = MAP * MAP;
const NUMBERS = 256;

/** For each number of the map, 24 over how far it strays in ordinary photos, then 24 times its mean over that, a byte each. */
const USUAL = /* @__PURE__ */ atob('5V5fo3ZRVm5qWVJVgnn2tGJ/Xoxdh0psdnlSdV5jqGxUbV2MfHBtUGxxk3FncGNXjXBqq39bZUJyb2BUcFxZWktLVlNpZmiBdbZmVV5MZ2dylGx61GCUelZzYmxaa1dUdmefeGNrZ241W3Z9dmpRdGphW21ccHWJa455ZKlhYr2WXldobEpJU3JfSHSAfLJFTV1MMGKEbHtfbWZofma+Wl1eZXt6VFp0UXiDYHJUZnybdHuNclVWWVhee2Zqa2BHU0WMalliYVBy7YBzdmxmelh5Xp+pcJ5hXWE9eGl1ZlJxWLtUdl1raVBmeHGcO3dYXWcya0prYEpokNNirGNl6g/y7v/3/xUlAxED/AkIChHZmgD9/A0FD/78/AkO9Q8G/v0J7vj89AQE/woF8fkA7wAKEhT05P4MD/v/+REQEgf7DBAK/gUI+QD1+AcR8gkQFuz8+u/v+gICBwP49QQA9gz8AvIH+ff69AfxBAYIIBMG/RIEChMCAf71DA0DBQMO5QcALQXwHQ32CvX9DP0UD+j66iny8vf0Jvf6B/MAD/MU6P8FAAkF+wIA5g8T4Pj6zgP1BgX6Ke6j+BgDFAX75esOJA4d+v4CAPUE/AX3Cfb8AhAJGBsS8gwC6BYWDxUG8AL/6QsD+ggUAhD3BQUQ5Pb86QwQDQvtBP//8ggK/vg=');
const usual = (at: number) => USUAL.charCodeAt(at);

export interface ThingPrint {
  /** What the finder's map says of the thing where it lies in its photo: tells where to look in another photo. */
  readonly spot: Float32Array;
  /** The same of the thing alone on grey: tells whether two things look the same. */
  readonly alone: Float32Array;
  /** The thing alone, {@link MAP} pixels a side, straight colours, its outline as alpha. */
  readonly picture: Uint8Array;
}

/** How alike two means of the finder's map are, up to 1. */
export const howNear = (a: Float32Array, b: Float32Array): number => { let sum = 0; for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!; return sum; };
function toLengthOne(values: Float32Array): Float32Array {
  const length = Math.sqrt(howNear(values, values)) || 1;
  for (let i = 0; i < values.length; i++) values[i]! /= length;
  return values;
}

/** One place of the map without what every photo shows there, at length one. */
function placeOf(map: Float32Array, place: number, into: Float32Array): Float32Array {
  for (let n = 0; n < NUMBERS; n++) into[n] = map[n * PLACES + place]! * usual(n) - ((usual(NUMBERS + n) << 24) >> 24);
  return toLengthOne(into);
}

/** The map's mean over the places a thing covers (0 to 1 each). */
export function meanOfMap(map: Float32Array, cover: Float32Array): Float32Array {
  // Somebody's small thing may cover no place by half.
  const least = Math.min(0.5, 0.8 * cover.reduce((most, share) => Math.max(most, share), 0));
  const row = new Float32Array(NUMBERS), mean = new Float32Array(NUMBERS);
  for (let place = 0; place < PLACES; place++) {
    const share = cover[place]!;
    if (share === 0 || share < least) continue;
    placeOf(map, place, row);
    for (let n = 0; n < NUMBERS; n++) mean[n]! += share * row[n]!;
  }
  return toLengthOne(mean);
}

/** How much of each place of the map an outline covers. */
export function coverOf(bits: Uint32Array): Float32Array {
  const cover = new Float32Array(PLACES), step = THING_PLANE / MAP;
  for (let y = 0; y < THING_PLANE; y++) for (let x = 0; x < THING_PLANE; x++) {
    if (hasCell(bits, y * THING_PLANE + x)) cover[Math.floor(y / step) * MAP + Math.floor(x / step)]! += 1 / (step * step);
  }
  return cover;
}

/** Points no nearer than this many places: a big thing is asked about in few of them. */
const POINTS_APART = 5;

/** Where in a photo the marked thing may lie, the likeliest first, in shares of the photo. */
export function likelyPoints(map: Float32Array, spot: Float32Array, most: number): { x: number; y: number }[] {
  const row = new Float32Array(NUMBERS), alike = new Float32Array(PLACES);
  for (let place = 0; place < PLACES; place++) alike[place] = howNear(placeOf(map, place, row), spot);
  const points: { x: number; y: number }[] = [];
  while (points.length < most) {
    let best = -1;
    for (let place = 0; place < PLACES; place++) if (alike[place]! > -2 && (best < 0 || alike[place]! > alike[best]!)) best = place;
    if (best < 0) break;
    const x = best % MAP, y = Math.floor(best / MAP);
    points.push({ x: (x + 0.5) / MAP, y: (y + 0.5) / MAP });
    for (let v = Math.max(0, y - POINTS_APART); v <= Math.min(MAP - 1, y + POINTS_APART); v++) alike.fill(-3, v * MAP + Math.max(0, x - POINTS_APART), v * MAP + Math.min(MAP - 1, x + POINTS_APART) + 1);
  }
  return points;
}

/** What of the square around a thing is not thing: a little air stays on every side. */
const AIR = 1.1;

interface Frame { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

/** The box around an outline in cells of the finder's plane, or null for an empty one. */
export function outlineBox(bits: Uint32Array): { left: number; top: number; right: number; bottom: number } | null {
  let left = THING_PLANE, top = THING_PLANE, right = 0, bottom = 0;
  for (let y = 0; y < THING_PLANE; y++) for (let x = 0; x < THING_PLANE; x++) {
    if (!hasCell(bits, y * THING_PLANE + x)) continue;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  return right > left ? { left, top, right, bottom } : null;
}

/** The square around a thing in its own colours, `size` pixels a side, with its outline as alpha; null for an empty outline. */
function squareAround({ height, rgba: photo, width }: Frame, bits: Uint32Array, size: number): Uint8Array | null {
  const box = outlineBox(bits);
  if (!box) return null;
  const across = width / THING_PLANE, down = height / THING_PLANE;
  const side = AIR * Math.max((box.right - box.left) * across, (box.bottom - box.top) * down);
  const fromX = ((box.left + box.right) * across - side) / 2, fromY = ((box.top + box.bottom) * down - side) / 2;
  const square = new Uint8Array(size * size * 4);
  const bit = (x: number, y: number) => (x >= 0 && y >= 0 && x < THING_PLANE && y < THING_PLANE && hasCell(bits, y * THING_PLANE + x) ? 1 : 0);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = fromX + ((x + 0.5) * side) / size, v = fromY + ((y + 0.5) * side) / size;
    const cx = u / across - 0.5, cy = v / down - 0.5, bx = Math.floor(cx), by = Math.floor(cy), sx = cx - bx, sy = cy - by;
    const share = (bit(bx, by) * (1 - sx) + bit(bx + 1, by) * sx) * (1 - sy) + (bit(bx, by + 1) * (1 - sx) + bit(bx + 1, by + 1) * sx) * sy;
    if (share === 0) continue;
    const at = (y * size + x) * 4, px = Math.min(width - 1, Math.max(0, u - 0.5)), py = Math.min(height - 1, Math.max(0, v - 0.5));
    const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1), fx = px - x0, fy = py - y0;
    for (let c = 0; c < 3; c++) {
      const upper = photo[(y0 * width + x0) * 4 + c]! * (1 - fx) + photo[(y0 * width + x1) * 4 + c]! * fx;
      const lower = photo[(y1 * width + x0) * 4 + c]! * (1 - fx) + photo[(y1 * width + x1) * 4 + c]! * fx;
      square[at + c] = upper * (1 - fy) + lower * fy + 0.5;
    }
    square[at + 3] = 255 * share + 0.5;
  }
  return square;
}

/** The small picture of a thing: {@link MAP} pixels a side, straight colours, its outline as alpha; null for an empty outline. */
export function pictureOfThing(photo: Frame, bits: Uint32Array): Uint8Array | null {
  const step = 8, size = MAP * step, square = squareAround(photo, bits, size);
  if (!square) return null;
  const picture = new Uint8Array(PLACES * 4);
  for (let place = 0; place < PLACES; place++) {
    const sum = [0, 0, 0], left = (place % MAP) * step, top = Math.floor(place / MAP) * step;
    let inside = 0;
    for (let y = top; y < top + step; y++) for (let x = left; x < left + step; x++) {
      const at = (y * size + x) * 4;
      if (square[at + 3]! < 128) continue;
      inside++;
      for (let c = 0; c < 3; c++) sum[c]! += square[at + c]!;
    }
    if (inside) picture.set([sum[0]! / inside, sum[1]! / inside, sum[2]! / inside, (255 * inside) / (step * step)], place * 4);
  }
  return picture;
}

/** What the finder reads: pixels a side, the ground around the thing, and the mean lightness every thing is brought to. */
const READ = 1024;
const GREY = [124, 116, 104] as const;
const EVEN_LIGHT = 118;

/** The thing alone on grey for the finder, as large as it goes. `picture` is its {@link pictureOfThing}. */
export function thingOnGrey(photo: Frame, bits: Uint32Array, picture: Uint8Array): Frame {
  const rgba = squareAround(photo, bits, READ) ?? new Uint8Array(READ * READ * 4);
  let light = 0, inside = 0;
  for (let at = 0; at < picture.length; at += 4) {
    light += picture[at + 3]! * (0.299 * picture[at]! + 0.587 * picture[at + 1]! + 0.114 * picture[at + 2]!);
    inside += picture[at + 3]!;
  }
  const gain = Math.min(4, Math.max(0.5, (EVEN_LIGHT * inside) / (light || 1)));
  for (let at = 0; at < rgba.length; at += 4) {
    const share = rgba[at + 3]! / 255;
    for (let c = 0; c < 3; c++) rgba[at + c] = Math.min(255, rgba[at + c]! * gain) * share + GREY[c]! * (1 - share);
    rgba[at + 3] = 255;
  }
  return { width: READ, height: READ, rgba };
}

/** The mean of the finder's map of {@link thingOnGrey} over the thing itself. */
export function meanAlone(map: Float32Array, picture: Uint8Array): Float32Array {
  const cover = new Float32Array(PLACES);
  for (let place = 0; place < PLACES; place++) if (picture[place * 4 + 3]! >= 128) cover[place] = 1;
  return meanOfMap(map, cover);
}

/** A picture made ready for laying on another: which places are thing, which wholly, and their colours in cube roots of light. */
interface Laying { readonly thing: Uint8Array; readonly whole: Uint8Array; readonly roots: Float32Array; readonly bounds: readonly [number, number, number, number] }

function layingOf(picture: Uint8Array): Laying {
  const thing = new Uint8Array(PLACES), whole = new Uint8Array(PLACES), roots = new Float32Array(PLACES * 3);
  let left = MAP, top = MAP, right = 0, bottom = 0;
  for (let place = 0; place < PLACES; place++) {
    const alpha = picture[place * 4 + 3]!;
    if (alpha < 128) continue;
    thing[place] = 1;
    if (alpha >= 230) whole[place] = 1;
    for (let c = 0; c < 3; c++) {
      const v = picture[place * 4 + c]! / 255;
      roots[place * 3 + c] = Math.cbrt((v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) + 0.0008);
    }
    const x = place % MAP, y = Math.floor(place / MAP);
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { thing, whole, roots, bounds: [left, top, right, bottom] };
}

/**
 * A move of one picture onto the other, around the middle of both: `x' = (ax + by + c) / (gx + hy + 1)` and
 * `y' = (dx + ey + f) / (gx + hy + 1)`. The last two lean the thing a little, as another angle does.
 */
type Move = readonly number[];
const MIDDLE = (MAP - 1) / 2;

function backwards([a, b, c, d, e, f, g, h]: Move): Move {
  const whole = a! * e! - b! * d!;
  return [e! - f! * h!, c! * h! - b!, b! * f! - c! * e!, f! * g! - d!, a! - c! * g!, c! * d! - a! * f!, d! * h! - e! * g!, b! * g! - a! * h!].map((v) => v / whole);
}

/** Lays `a` on `b`: how much of both outlines they share, and how far the shared colours are apart under `gains`. */
function lay(a: Laying, b: Laying, move: Move, gains: readonly number[] | null, pairs?: number[]): { shared: number; apart: number } {
  const [p, q, r, s, t, u, v, w] = backwards(move) as [number, number, number, number, number, number, number, number];
  let both = 0, either = 0, sum = 0, seen = 0;
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    const X = x - MIDDLE, Y = y - MIDDLE, deep = v * X + w * Y + 1;
    const ax = Math.round((p * X + q * Y + r) / deep + MIDDLE), ay = Math.round((s * X + t * Y + u) / deep + MIDDLE);
    const at = y * MAP + x, from = ay * MAP + ax;
    const isA = ax >= 0 && ay >= 0 && ax < MAP && ay < MAP && a.thing[from] === 1, isB = b.thing[at] === 1;
    if (isA || isB) either++;
    if (!isA || !isB) continue;
    both++;
    if (!a.whole[from] || !b.whole[at]) continue;
    pairs?.push(from, at);
    if (!gains) continue;
    seen++;
    let apart = 0;
    for (let c = 0; c < 3; c++) apart += Math.abs(a.roots[from * 3 + c]! * gains[c]! - b.roots[at * 3 + c]!);
    sum += Math.min(0.3, apart);
  }
  return { shared: either ? both / either : 0, apart: gains && seen ? sum / seen / gains[3]! : 1 };
}

/** What light `b` is in when `a` lies on it: how much brighter, how much another tint (natural logs of light). */
interface Light { readonly gains: readonly number[]; readonly brighter: number; readonly tint: number }

function lightOf(a: Laying, b: Laying, pairs: readonly number[]): Light {
  const middles = [0, 1, 2].map((c) => {
    const logs = new Float32Array(pairs.length / 2);
    for (let i = 0; i < logs.length; i++) logs[i] = Math.log(b.roots[pairs[2 * i + 1]! * 3 + c]! / a.roots[pairs[2 * i]! * 3 + c]!);
    return logs.sort()[logs.length >> 1]!;
  });
  const mean = (middles[0]! + 2 * middles[1]! + middles[2]!) / 4, tints = middles.map((middle) => middle - mean);
  // A stronger tint is another colour of the thing, not another light, and stays as a difference.
  return {
    gains: [...tints.map((tint) => Math.exp(mean + Math.max(-0.067, Math.min(0.067, tint)))), Math.exp(mean / 2)],
    brighter: 3 * mean, tint: 3 * (Math.max(...tints) - Math.min(...tints)),
  };
}

/** The first moves to try: every turn within 40 degrees, plain and mirrored, brought to the other's bounds. */
function firstMoves(a: Laying, b: Laying): Move[] {
  const moves: Move[] = [];
  const [left, top, right, bottom] = b.bounds;
  for (const flip of [1, -1]) for (let turn = -40; turn <= 40; turn += 10) {
    const cos = Math.cos((turn * Math.PI) / 180), sin = Math.sin((turn * Math.PI) / 180);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let place = 0; place < PLACES; place++) {
      if (!a.thing[place]) continue;
      const x = (place % MAP) - MIDDLE, y = Math.floor(place / MAP) - MIDDLE, tx = cos * flip * x - sin * y, ty = sin * flip * x + cos * y;
      x0 = Math.min(x0, tx); x1 = Math.max(x1, tx); y0 = Math.min(y0, ty); y1 = Math.max(y1, ty);
    }
    const kx = (right - left) / (x1 - x0), ky = (bottom - top) / (y1 - y0);
    if (!(Math.max(kx, ky) < 1.7 * Math.min(kx, ky))) continue;
    moves.push([cos * flip * kx, -sin * kx, left - MIDDLE - x0 * kx, sin * flip * ky, cos * ky, top - MIDDLE - y0 * ky, 0, 0]);
  }
  return moves;
}

/** Fewer shared places than this say nothing about light or colour. */
const PAIRS_LEAST = 60;
const STEPS = [0.06, 0.06, 1.6, 0.06, 0.06, 1.6, 0.0018, 0.0018];
const LEANS = 0.009;
/** Single steps of each number, and a turn and a change of size, which move two at once. */
const TRIES: readonly (readonly (readonly [number, number])[])[] = [...STEPS.map((_, i) => [[i, 1]] as const), [[1, 1], [3, -1]], [[0, 1], [4, 1]]];

/** Betters a move step by step until the outlines and the colours lie as well as they can. */
function settle(a: Laying, b: Laying, first: Move): { move: Move; light: Light; fits: number } | null {
  let move = first, pairs: number[] = [];
  lay(a, b, move, null, pairs);
  if (pairs.length < 2 * PAIRS_LEAST) return null;
  let light = lightOf(a, b, pairs);
  const worth = (at: Move) => { const { shared, apart } = lay(a, b, at, light.gains); return shared - 2.2 * apart; };
  let fits = worth(move);
  for (let size = 1, round = 0; round < 7 && size > 0.1; round++) {
    let isBetter = false;
    for (const parts of TRIES) for (const way of [1, -1]) {
      const next = [...move];
      for (const [i, share] of parts) next[i]! += way * share * STEPS[i]! * size;
      if (Math.abs(next[6]!) > LEANS || Math.abs(next[7]!) > LEANS) continue;
      const value = worth(next);
      if (value > fits + 1e-5) { fits = value; move = next; isBetter = true; }
    }
    if (round === 2) { pairs = []; lay(a, b, move, null, pairs); light = lightOf(a, b, pairs); fits = worth(move); }
    if (!isBetter) size /= 2;
  }
  return { move, light, fits };
}

/** Both pictures in Lab at the middle of the two lights, dark pairs lifted, so that no pair is judged more mildly for being dark. */
function inLab(from: Laying, scale: readonly number[]): Float32Array {
  const lab = new Float32Array(PLACES * 3), bend = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  for (let place = 0; place < PLACES; place++) {
    if (!from.thing[place]) continue;
    const [r, g, b] = [0, 1, 2].map((c) => Math.min(1, (from.roots[place * 3 + c]! * scale[c]!) ** 3)) as [number, number, number];
    const x = bend((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = bend(0.2126 * r + 0.7152 * g + 0.0722 * b), z = bend((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    lab.set([116 * y - 16, 500 * (x - y), 200 * (y - z)], place * 3);
  }
  return lab;
}

/** The colours of two places count as the same up to this difference in Lab. */
const SAME_COLOUR = 8;

/** Share of both outlines that lies on each other in the same colour, a place to either side allowed. */
function agreeing(a: Laying, b: Laying, move: Move): { agree: number; light: Light } | null {
  const pairs: number[] = [], { shared } = lay(a, b, move, null, pairs);
  if (pairs.length < 2 * PAIRS_LEAST) return null;
  const light = lightOf(a, b, pairs), half = light.gains[3]!;
  let sum = 0, wholes = 0;
  for (let place = 0; place < PLACES; place++) if (b.whole[place]) { sum += b.roots[place * 3 + 1]! / half; wholes++; }
  const lift = Math.min(1.6, Math.max(1, (0.55 * wholes) / sum)) / half;
  const labA = inLab(a, light.gains.map((gain) => gain * lift)), labB = inLab(b, [lift, lift, lift]);
  let same = 0;
  for (let i = 0; i < pairs.length; i += 2) {
    const x = pairs[i]! % MAP, y = Math.floor(pairs[i]! / MAP), at = pairs[i + 1]! * 3;
    let near = Infinity;
    for (let v = Math.max(0, y - 1); v <= Math.min(MAP - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(MAP - 1, x + 1); u++) {
      const from = v * MAP + u;
      if (a.whole[from]) near = Math.min(near, Math.hypot(labA[from * 3]! - labB[at]!, labA[from * 3 + 1]! - labB[at + 1]!, labA[from * 3 + 2]! - labB[at + 2]!));
    }
    if (near < SAME_COLOUR) same++;
  }
  return { agree: (2 * shared * same) / pairs.length, light };
}

/** What laying one thing on another shows. */
export interface Laid {
  /** Share of both that agrees in place and colour, up to 1. */
  readonly agree: number;
  /** How much brighter the other is, and how far its tint is from the first one's (natural logs of light). */
  readonly brighter: number;
  readonly tint: number;
  /** How unevenly the first is stretched to lie on the other (natural log). */
  readonly stretch: number;
}

/** Lays the marked thing on others, picture on picture; its own is made ready once. */
export function layOnOthers(marked: Uint8Array): (other: Uint8Array) => Laid {
  const a = layingOf(marked);
  return (other) => {
    const b = layingOf(other);
    const starts = firstMoves(a, b).map((move) => {
      const pairs: number[] = [];
      lay(a, b, move, null, pairs);
      if (pairs.length < 2 * PAIRS_LEAST) return { move, fits: -1 };
      const { apart, shared } = lay(a, b, move, lightOf(a, b, pairs).gains);
      return { move, fits: shared - 2.2 * apart };
    }).sort((p, q) => q.fits - p.fits).slice(0, 3);
    let best: ReturnType<typeof settle> = null;
    for (const { move } of starts) { const next = settle(a, b, move); if (next && (!best || next.fits > best.fits)) best = next; }
    const found = best && best.fits > 0 ? agreeing(a, b, best.move) : null;
    if (!best || !found) return { agree: 0, brighter: 0, tint: 0, stretch: 0 };
    const [p, q, , r, s] = best.move as [number, number, number, number, number];
    const turned = Math.hypot((p + s) / 2, (r - q) / 2), mirrored = Math.hypot((p - s) / 2, (q + r) / 2);
    return { agree: found.agree, brighter: found.light.brighter, tint: found.light.tint, stretch: Math.log((turned + mirrored) / Math.max(1e-6, Math.abs(turned - mirrored))) };
  };
}

/** From here on, the mean of what agrees and how alike the finder finds them, a thing may be the same. */
const MAYBE = 0.75;
/** What agrees less than this stays under {@link MAYBE} however alike the finder finds it, so the finder need not read it. */
export const AGREES_LEAST = 2 * MAYBE - 1;

/** How surely two things are the same, 0 to 1, or null when they are not. */
export function sameness(alike: number, { agree }: Laid): number | null {
  const mean = (alike + agree) / 2;
  return mean >= MAYBE ? mean : null;
}

/** Whether both say the same kind of thing, though perhaps in another light, tint or shape. */
export const isAlikeInBoth = (alike: number, { agree }: Laid): boolean => alike >= 0.8 && agree >= 0.8;

/** Whether nobody has to look: alike in both, and neither light, tint nor shape is far off. */
export const isSurelySame = (alike: number, laid: Laid): boolean =>
  isAlikeInBoth(alike, laid) && Math.abs(laid.brighter) <= 1.1 && laid.tint <= 0.6 && laid.stretch <= 0.13;
