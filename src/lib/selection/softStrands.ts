// Single hairs at the edge of a cut-out. The steps before draw one line round the thing, which turns loose hair and fur into
// clumps. Here, where the rim is made of strands in front of a calm ground of another color, every pixel's share is solved
// from the photo: in a small window the share is a straight line of the color (after Levin, Lischinski and Weiss, "A
// Closed-Form Solution to Natural Image Matting", 2008). `strandColors` then gives the strands' own color, without the wall.
//
// It is decided stretch by stretch along the rim. A mug, a face or fur on sand has no such stretch and keeps its edge to the bit.

import { srgbToLinear } from '@/lib/color/color';

import type { HairMap } from './hairMap';

type Bytes = Uint8Array | Uint8ClampedArray;
interface Photo { readonly width: number; readonly height: number; readonly data: Bytes; /** The longer side of the photo, where this is only a part of one. */ readonly long?: number }

const GROUND = 0, OPEN = 1, THING = 2;
/** The most pixels that are worked on: a larger photo is read at a half or a third of its size, and the lines of color are carried up. */
const MOST_PIXELS = 4_500_000;
/** The open band's least width in pixels, its most and the side of a cell as shares of the photo's longer side. */
const LEAST = 3, MOST = 0.026, CELL = 0.004;
/**
 * What makes a stretch of the rim hair, tried on drawn hair, fur, feathers and wool and on 31 products, none of which may change.
 * The ground: unrest in levels up to which it is `calm` and from which nothing is read (`restless`), the difference to the
 * thing's color (`near`, `apart`), the least light (`dark`), and how much of it may lie inside the thing (`alike`) or lean to
 * its color (`strays`). A strand: how far it rises over the ground (`ridge`) and at most (`over`, 1 is the thing's color), and
 * how many pixels of strands there are to the rim's length (`few`, `many`) and at `least`. `loose` is what a stretch may fall
 * to at its ends, `wide` and `smooth` how it is widened and evened out.
 */
const GATE = { calm: 9, restless: 12, near: 60, apart: 85, ridge: 0.16, few: 0.4, many: 0.8, least: 7, loose: 0.4, strays: 0.3, alike: 0.05, dark: 42, smooth: 2, wide: 0.6, over: 1.5 };
/**
 * What tells hair where that is known to be: `person`, the people model saw hair there; `mask`, the cut-out itself holds strands by now. Gaps
 * between strands count as well there, which a basket or a knitted shoe has too, and the ground may be darker and less calm.
 * `hairy` is how much of a cut-out's rim are strands before it counts as hair by itself.
 */
type Sign = 'photo' | 'person' | 'mask';
const KNOWN = { hairy: 0.39, ...GATE, calm: 15, restless: 24, near: 85, apart: 110, few: 1.2, many: 3, strays: 0.6, alike: 0.12, dark: 10 };
/**
 * How deep the open band goes. `far`: where hair is known, a long one ends up to so many times further out, but only before a
 * ground of at most so much unrest (`even`, `uneven`). Inward, what has the ground's color to within `same` times its unrest and
 * `slack` levels is a gap at any depth, and haze that lies nearer to the ground than to the thing one as deep as `haze`, a share of the band. Where no hair
 * is known `haze` is for a cut-out that holds strands already: a tan basket before a cream wall has such straws all along its rim.
 */
const DEPTH = { far: 3, even: 7, uneven: 11, same: 1.6, slack: 8, haze: 0.6, known: 0.15 };
/** A wide, even patch that the line before called ground: its half side in strands' widths, how far out it begins, the share from which it is no patch, and how much the line before weighs. */
const PATCH = { around: 3, out: 0.5, most: 0.5, line: 1.5 };
/** A gap deeper inside than the open band: at most so much of the thing's color, so far off the line between the two colors, and opened with so many pixels round it. */
const GAP = { mix: 0.6, off: 0.12, wide: 2 };
/** Glints in the thing itself: from `from` to `to` inside, shares of the photo's longer side, a pixel is whole although its color says less, by `much` times how far the hair's own color goes to and fro. */
const GLINT = { much: 3, from: 0.01, to: 0.022, plain: 0.1, most: 0.2 };
/** The solver: `prior` is the weight of each pixel's own first guess, `steps` those of the coarse, middle and full size; `crisp` and `marks` (`known` where hair is known, `most` in all) clear what is hardly there, `smooth`, `edge` and `own` hold the strands' own color together. */
const SOLVE = { epsilon: 2e-6, prior: 0.2, steps: [60, 16, 6], tile: 1024, overlap: 48, slack: 2e-4, off: 0.12, far: 0.0004, clear: 0.25, floor: 0.15, crisp: 0.04, joined: 0.08, marks: 0.02, known: 0.03, most: 0.15, smooth: 5e-3, edge: 0.1, own: 0.2 };

const LINEAR = /* @__PURE__ */ Float32Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));
/** Between linear light, where a mix is a line, and what the eye and the noise go by. */
const EVEN = /* @__PURE__ */ LINEAR.map((v) => v ** 0.8);
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ramp = (v: number, from: number, to: number) => clamp((v - from) / (to - from));

/** `Math.hypot(a, b, c) < limit`, which is slow, asked only where its last digits count. */
function isShorter(a: number, b: number, c: number, limit: number): boolean {
  const long = Math.sqrt(a * a + b * b + c * c);
  return Math.abs(long - limit) > 1e-9 * (long + 1) ? long < limit : Math.hypot(a, b, c) < limit;
}

/** The squares, so many pixels a side, in which a mask is read: most of a large one holds the same number all over. */
export const CALM_SIDE = 32;

/** Per square 1 where all of the mask is 0, 2 where all of it is 255, 0 where it is mixed. */
export function wholeSquares(mask: Uint8Array, w: number, h: number): Uint8Array {
  const across = Math.ceil(w / CALM_SIDE), down = Math.ceil(h / CALM_SIDE), out = new Uint8Array(across * down), bytes = new DataView(mask.buffer, mask.byteOffset, mask.length);
  for (let cy = 0; cy < down; cy += 1) for (let cx = 0; cx < across; cx += 1) {
    const x0 = cx * CALM_SIDE, x1 = Math.min(w, x0 + CALM_SIDE), y1 = Math.min(h, (cy + 1) * CALM_SIDE), value = mask[cy * CALM_SIDE * w + x0]!;
    if (value !== 0 && value !== 255) continue;
    const four = value === 0 ? 0 : -1;
    let isWhole = true;
    for (let y = cy * CALM_SIDE; y < y1 && isWhole; y += 1) {
      let i = y * w + x0; const end = y * w + x1;
      while (i + 4 <= end && bytes.getInt32(i) === four) i += 4;
      while (i < end && mask[i] === value) i += 1;
      isWhole = i === end;
    }
    if (isWhole) out[cy * across + cx] = value === 0 ? 1 : 2;
  }
  return out;
}

/** The same squares, but only those with none of another kind beside them: up to a square's side round them nothing changes. */
export function calmSquares(whole: Uint8Array, w: number, h: number): Uint8Array {
  const across = Math.ceil(w / CALM_SIDE), down = Math.ceil(h / CALM_SIDE), out = whole.slice();
  for (let cy = 0, c = 0; cy < down; cy += 1) for (let cx = 0; cx < across; cx += 1, c += 1) {
    if (!whole[c]) continue;
    for (let y = Math.max(0, cy - 1); y <= Math.min(down - 1, cy + 1); y += 1) for (let x = Math.max(0, cx - 1); x <= Math.min(across - 1, cx + 1); x += 1) if (whole[y * across + x] !== whole[c]) out[c] = 0;
  }
  return out;
}

/** Row by row, the pieces of each row that lie in squares not marked in `leave`. */
function eachIn(leave: Uint8Array, w: number, h: number, take: (from: number, end: number, y: number) => void): void {
  const across = Math.ceil(w / CALM_SIDE);
  for (let y = 0; y < h; y += 1) for (let cx = 0, row = Math.floor(y / CALM_SIDE) * across; cx < across; cx += 1) if (!leave[row + cx]) take(y * w + cx * CALM_SIDE, Math.min((y + 1) * w, y * w + (cx + 1) * CALM_SIDE), y);
}

/** The squares whose pixels all lie more than so many steps from the next pixel of the other kind: `inner` for what is wholly covered, `outer` for what is wholly clear. */
function farSquares(whole: Uint8Array, w: number, h: number, inner: number, outer: number): Uint8Array {
  const across = Math.ceil(w / CALM_SIDE), out = whole.slice();
  let ring = calmSquares(whole, w, h);
  // Whoever is still calm after so many rounds has so many squares of its own kind on every side.
  for (let round = 1; (round - 1) * CALM_SIDE <= Math.max(inner, outer); round += 1) {
    for (let c = 0; c < out.length; c += 1) if (!ring[c] && round <= Math.ceil((whole[c] === 2 ? inner : outer) / CALM_SIDE)) out[c] = 0;
    ring = calmSquares(ring, across * CALM_SIDE, Math.ceil(h / CALM_SIDE) * CALM_SIDE);
  }
  return out;
}

/** City-block steps, up to 255, to the nearest pixel of `kind` that is `target`. */
function stepsTo(kind: Uint8Array, target: number, w: number, h: number): Uint8Array {
  // A row beyond the first and the last from which nothing is reached.
  const n = w * h, all = new Uint8Array(n + w * 2).fill(255), steps = all.subarray(w, w + n);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0, least = 255; x < w; x += 1, i += 1) {
    if (kind[i] === target) least = 0; else { const up = all[i]!; if (up < least) least = up; if (least < 255) least += 1; }
    steps[i] = least;
  }
  for (let y = h - 1, i = n - 1; y >= 0; y -= 1) for (let x = w - 1, least = 255; x >= 0; x -= 1, i -= 1) {
    const mine = steps[i]!, down = all[i + w * 2]!;
    if (down < least) least = down;
    if (least + 1 < mine) { least += 1; steps[i] = least; } else least = mine;
  }
  return steps;
}

/** Of a mask of 0 and 1: in each 1 the steps to the nearest 0, and in each 0 those to the nearest 1. The squares in `far` are left out: 255 stands there, and more than the true number may stand behind them. */
function stepsInAndOut(solid: Uint8Array, w: number, h: number, far: Uint8Array | null = null): { readonly inside: Uint8Array; readonly outside: Uint8Array } {
  const n = w * h, ins = new Uint8Array(n + w * 2), outs = new Uint8Array(n + w * 2), across = Math.ceil(w / CALM_SIDE);
  for (const all of [ins, outs]) { all.fill(255, 0, w); all.fill(255, n + w); }
  for (let y = 0; y < h; y += 1) for (let cx = 0, a = 255, b = 255, row = Math.floor(y / CALM_SIDE) * across; cx < across; cx += 1) {
    const from = y * w + cx * CALM_SIDE, end = Math.min((y + 1) * w, from + CALM_SIDE), is = far ? far[row + cx]! : 0;
    if (is) { (is === 2 ? ins : outs).fill(255, from + w, end + w); a = is === 2 ? 255 : 0; b = is === 2 ? 0 : 255; continue; }
    for (let i = from; i < end; i += 1) {
      if (solid[i]) { const up = ins[i]!; if (up < a) a = up; if (a < 255) a += 1; b = 0; ins[i + w] = a; } else { const up = outs[i]!; if (up < b) b = up; if (b < 255) b += 1; a = 0; outs[i + w] = b; }
    }
  }
  for (let y = h - 1; y >= 0; y -= 1) for (let cx = across - 1, a = 255, b = 255, row = Math.floor(y / CALM_SIDE) * across; cx >= 0; cx -= 1) {
    const from = y * w + cx * CALM_SIDE, end = Math.min((y + 1) * w, from + CALM_SIDE), is = far ? far[row + cx]! : 0;
    if (is) { a = is === 2 ? 255 : 0; b = is === 2 ? 0 : 255; continue; }
    for (let i = end - 1, at = i + w; i >= from; i -= 1, at -= 1) {
      if (solid[i]) { const mine = ins[at]!, down = ins[at + w]!; if (down < a) a = down; if (a + 1 < mine) { a += 1; ins[at] = a; } else a = mine; b = 0; } else { const mine = outs[at]!, down = outs[at + w]!; if (down < b) b = down; if (b + 1 < mine) { b += 1; outs[at] = b; } else b = mine; a = 0; }
    }
  }
  return { inside: ins.subarray(w, w + n), outside: outs.subarray(w, w + n) };
}

/** Sums over the `around` cells on each side, `size` numbers per cell. */
function summed(cells: Float32Array, size: number, gw: number, gh: number, around: number): Float32Array {
  const wide = gw * size, across = new Float32Array(cells.length), out = new Float32Array(cells.length), reach = around * size, sums = new Float64Array(wide);
  for (let y = 0; y < gh; y += 1) for (let c = 0; c < size; c += 1) {
    const from = y * wide + c, end = (y + 1) * wide;
    let sum = 0;
    for (let at = from; at < Math.min(end, from + reach); at += size) sum += cells[at]!;
    for (let at = from; at < end; at += size) {
      if (at + reach < end) sum += cells[at + reach]!;
      if (at - reach - size >= from) sum -= cells[at - reach - size]!;
      across[at] = sum;
    }
  }
  for (let y = 0; y < Math.min(gh, around); y += 1) for (let k = 0, at = y * wide; k < wide; k += 1, at += 1) sums[k]! += across[at]!;
  for (let y = 0; y < gh; y += 1) {
    const at = y * wide, more = y + around < gh ? (y + around) * wide : -1, less = y - around - 1 >= 0 ? (y - around - 1) * wide : -1;
    for (let k = 0; k < wide; k += 1) {
      let sum = sums[k]!;
      if (more >= 0) sum += across[more + k]!;
      if (less >= 0) sum -= across[less + k]!;
      sums[k] = sum; out[at + k] = sum;
    }
  }
  return out;
}

/** A photo with a cut-out, as large as it is worked on, and where along the rim the strands are. */
interface Rim {
  readonly by: number; readonly w: number; readonly h: number; readonly data: Uint8Array; readonly kept: Uint8Array;
  /** Where the part that is worked on lies in the photo, in its pixels, and the whole photo's longer side in the part's. */
  readonly left: number; readonly top: number; readonly long: number;
  readonly cell: number; readonly gw: number; readonly gh: number;
  /** Per cell the ground's mean color and unrest, in levels, and the thing's: weight, r, g, b, unrest. */
  readonly ground: Float32Array; readonly thing: Float32Array;
  readonly inside: Uint8Array; readonly outside: Uint8Array;
  /** Hair is known to be there. */
  readonly known: boolean;
  /** How many pixels wide the open band may be on either side. */
  readonly most: number;
  /** How deep inside the rim haze is read as half ground, as a share of the photo's longer side. */
  readonly haze: number;
  /** Per cell how far the strands' way is taken, 0 to 1. */
  readonly much: Float32Array;
}

/** The part of the photo round the thing, smaller where the photo is large; null without a thing, or where the photo is not opaque: a see-through pixel has no ground of its own to tell from. */
/** `whole`: its squares that are wholly clear or wholly covered. */
type Part = Pick<Rim, 'by' | 'w' | 'h' | 'data' | 'kept' | 'left' | 'top' | 'long'> & { readonly whole: Uint8Array };
function partOf(kept: Uint8Array, { data: bytes, height, long: whole, width }: Photo): Part | null {
  const by = Math.ceil(Math.sqrt(width * height / MOST_PIXELS)), side = whole ?? Math.max(width, height), round = Math.ceil(side * MOST * 3);
  // A pixel at once: red and blue, green and opacity are added up in pairs.
  const data = bytes.byteOffset % 4 ? new Uint8Array(bytes) : bytes, pixels = new Int32Array(data.buffer, data.byteOffset, data.length >> 2), PAIR = 0x00ff00ff, fours = new DataView(kept.buffer, kept.byteOffset, kept.length);
  /** The first covered pixel from `i` on, before `end`. */
  const next = (i: number, end: number): number => { while (i + 4 <= end && (fours.getInt32(i) & 0x80808080) === 0) i += 4; while (i < end && kept[i]! < 128) i += 1; return i; };
  let left = width, right = -1, top = 0, foot = height - 1;
  while (top < height && next(top * width, (top + 1) * width) === (top + 1) * width) top += 1;
  while (foot > top && next(foot * width, (foot + 1) * width) === (foot + 1) * width) foot -= 1;
  for (let y = top; y <= foot; y += 1) {
    const row = y * width; left = next(row, row + left) - row;
    let x = width - 1; while (x > right && (x - 3 > right && (fours.getInt32(row + x - 3) & 0x80808080) === 0)) x -= 4;
    while (x > right && kept[row + x]! < 128) x -= 1;
    right = x;
  }
  if (right < 0) return null;
  left = Math.max(0, left - round); top = Math.max(0, top - round); left -= left % by; top -= top % by;
  const w = Math.floor((Math.min(width, right + round) - left) / by), h = Math.floor((Math.min(height, foot + round) - top) / by), colors = new Uint8Array(w * h * 4), to = new Int32Array(colors.buffer), small = new Uint8Array(w * h), all = by * by;
  // The mean of so many bytes by their sum, rounded.
  const mean = Uint8Array.from({ length: all * 255 + 1 }, (_, sum) => sum / all + 0.5);
  let opaque = -1;
  for (let y = 0, i = 0; y < h; y += 1) {
    const from = (y * by + top) * width + left;
    if (by === 1) { to.set(pixels.subarray(from, from + w), i); small.set(kept.subarray(from, from + w), i); for (const end = i + w; i < end; i += 1) opaque &= to[i]!; continue; }
    if (by === 2) {
      for (let x = 0, a = from, c = from + width; x < w; x += 1, i += 1, a += 2, c += 2) {
        const p = pixels[a]!, q = pixels[a + 1]!, r = pixels[c]!, s = pixels[c + 1]!;
        small[i] = (kept[a]! + kept[a + 1]! + kept[c]! + kept[c + 1]! + 2) >> 2; opaque &= p & q & r & s;
        to[i] = (((p & PAIR) + (q & PAIR) + (r & PAIR) + (s & PAIR) + 0x00020002) >>> 2) & PAIR | ((((p >>> 8) & PAIR) + ((q >>> 8) & PAIR) + ((r >>> 8) & PAIR) + ((s >>> 8) & PAIR) + 0x00020002) << 6) & ~PAIR;
      }
      continue;
    }
    for (let x = 0; x < w; x += 1, i += 1) {
      let share = 0, even = 0, odd = 0;
      for (let line = 0, a = from + x * by; line < by; line += 1, a += width) for (let k = a; k < a + by; k += 1) { const p = pixels[k]!; share += kept[k]!; even += p & PAIR; odd += (p >>> 8) & PAIR; opaque &= p; }
      small[i] = mean[share]!; to[i] = mean[even & 0xffff]! | mean[odd & 0xffff]! << 8 | mean[even >>> 16]! << 16 | mean[odd >>> 16]! << 24;
    }
  }
  if (opaque >>> 24 !== 255) return null;
  return { by, w, h, data: colors, kept: small, left, top, long: side / by, whole: wholeSquares(small, w, h) };
}

/** Where strands stand in front of a calm ground of another color; null where they do nowhere. */
function findRim(part: Part, photo: Photo, sign: Sign, hair: HairMap | null = null): Rim | null {
  if (sign === 'mask' && !holdsStrands(part)) return null;
  const known = sign !== 'photo', gate = known ? KNOWN : GATE, { data, h, kept, long, w } = part, n = w * h, span = Math.min(250, Math.round(long * MOST)), most = known ? Math.min(250, span * DEPTH.far) : span, least = leastBand(long), cell = Math.max(6, Math.round(long * CELL)), solid = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) solid[i] = kept[i]! >> 7;
  // Deep in the thing nothing but that is asked: so deep that `least` is passed twice.
  const { whole } = part, calm = calmSquares(whole, w, h), isDeepCalm = least * 2 <= CALM_SIDE;
  let { inside, outside } = stepsInAndOut(solid, w, h, isDeepCalm ? calm.map((is) => (is === 2 ? 2 : 0)) : null);
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), around = Math.ceil(span * 1.2 / cell);
  const step = Math.max(1, Math.floor(cell / 6)), firstAt = (c: number) => Math.ceil(c * cell / step) * step;
  // Whole numbers are summed; more than these many squares of a color would not fit into a cell to the last digit, and are rounded one by one as ever.
  const isExact = Math.ceil(cell / step) ** 2 * 195_075 < 2 ** 24;
  /** Adds the colors of a cell's pixels that `take` names, in every `step`th row and column. */
  const addCell = (cells: Float32Array, cx: number, cy: number, take: Uint8Array, value: number, g: number) => {
    let count = 0, r = 0, gr = 0, b = 0, all = 0;
    for (let y = firstAt(cy), y1 = Math.min(h, (cy + 1) * cell), x0 = firstAt(cx), x1 = Math.min(w, (cx + 1) * cell); y < y1; y += step) for (let i = y * w + x0, end = y * w + x1; i < end; i += step) {
      if (take[i] !== value) continue;
      const u = data[i * 4]!, v = data[i * 4 + 1]!, z = data[i * 4 + 2]!, long = u * u + v * v + z * z;
      count += 1; r += u; gr += v; b += z; all = isExact ? all + long : Math.fround(all + long);
    }
    cells[g] = count; cells[g + 1] = r; cells[g + 2] = gr; cells[g + 3] = b; cells[g + 4] = all;
  };
  /** The same for every cell that holds such pixels, by its bit in `holds`. */
  const sumsOf = (take: Uint8Array, value: number, holds: Uint8Array): Float32Array => { const cells = new Float32Array(gw * gh * 5); for (let cy = 0, c = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1, c += 1) if (holds[c]! & value) addCell(cells, cx, cy, take, value, c * 5); return cells; };
  /** Mean color and unrest per cell, from the sums of the cells round it. */
  const meanOf = (cells: Float32Array, reach = around): Float32Array => {
    const stats = summed(cells, 5, gw, gh, reach);
    for (let at = 0; at < stats.length; at += 5) {
      const count = stats[at]!; if (count < 6) { stats.fill(0, at, at + 5); continue; }
      const r = stats[at + 1]! / count, g = stats[at + 2]! / count, b = stats[at + 3]! / count;
      stats[at + 4] = Math.sqrt(Math.max(0, stats[at + 4]! / count - r * r - g * g - b * b)); stats[at] = count; stats[at + 1] = r; stats[at + 2] = g; stats[at + 3] = b;
    }
    return stats;
  };
  // A dotted dress, a beard before dark leaves and a chin have lines and gaps as well: the bolder reading is for hair alone.
  const hairy = hair && Float32Array.from({ length: gw * gh }, (_, c) => {
    const x = (c % gw + 0.5) * cell * part.by + part.left, y = (Math.floor(c / gw) + 0.5) * cell * part.by + part.top;
    return ramp(smoothly({ cell: 1, gw: hair.width, gh: hair.height }, hair.data, x / photo.width * hair.width, y / photo.height * hair.height) / 255, 0.4, 0.7);
  });
  // Dark hair beside a bright cheek is told from the ground by its own color, not by the skin's.
  const THINGS = 1, BESIDE = 2, CHANGED = 4, take = new Uint8Array(n), holds = new Uint8Array(gw * gh);
  for (let y = 0; y < h; y += step) for (let cx = 0, row = y * w, c = Math.floor(y / cell) * gw; cx < gw; cx += 1, c += 1) {
    const isRead = !hairy || hairy[c]! > 0.5;
    let any = 0;
    for (let i = row + firstAt(cx), end = row + Math.min(w, (cx + 1) * cell); i < end; i += step) {
      const deep = inside[i]!;
      if (deep > 0) { if (deep > least * 2 && isRead && kept[i]! >= 250) { take[i] = THINGS; any |= THINGS; } continue; }
      const off = outside[i]!;
      if (off < 255 && (off > span || (off > least * 2 && kept[i] === 0))) { take[i] = BESIDE; any |= BESIDE; }
    }
    holds[c]! |= any;
  }
  const things = sumsOf(take, THINGS, holds), besides = sumsOf(take, BESIDE, holds), thing = meanOf(things), first = meanOf(besides);
  // A long hair ends far from the head it belongs to.
  if (known) for (const far of [2, 4]) { const wider = meanOf(things, around * far); for (let g = 0; g < thing.length; g += 5) if (!thing[g] && wider[g]) thing.set(wider.subarray(g, g + 5), g); }
  // Loose hairs lie over the ground as well: what leans to the thing's color there is no unrest of the ground.
  for (let cy = 0, g = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1, g += 5) {
    if (!besides[g] || !first[g] || !thing[g]) continue;
    const gr = first[g + 1]!, gg = first[g + 2]!, gb = first[g + 3]!, dr = thing[g + 1]! - gr, dg = thing[g + 2]! - gg, db = thing[g + 3]! - gb, most = 0.2 * (dr * dr + dg * dg + db * db);
    let isOther = false;
    for (let y = firstAt(cy), y1 = Math.min(h, (cy + 1) * cell), x0 = firstAt(cx), x1 = Math.min(w, (cx + 1) * cell); y < y1; y += step) for (let i = y * w + x0, end = y * w + x1; i < end; i += step) {
      if (take[i] === BESIDE && !((data[i * 4]! - gr) * dr + (data[i * 4 + 1]! - gg) * dg + (data[i * 4 + 2]! - gb) * db < most)) { take[i] = 0; isOther = true; }
    }
    if (isOther) addCell(besides, cx, cy, take, BESIDE, g);
  }
  const ground = meanOf(besides);
  const r = Math.max(3, Math.round(long * 0.0016)), may = new Uint8Array(gw * gh), round = Math.max(1, Math.round(around / 3));
  // Every thing has shadows: before a nearly black ground no color tells the two apart.
  for (let c = 0; c < may.length; c += 1) {
    const g = c * 5; if (!ground[g] || !thing[g] || ground[g]! < first[g]! * (1 - gate.strays)) continue;
    const between = Math.hypot(thing[g + 1]! - ground[g + 1]!, thing[g + 2]! - ground[g + 2]!, thing[g + 3]! - ground[g + 3]!);
    may[c] = Math.round(255 * (1 - ramp(ground[g + 4]!, gate.calm, gate.restless)) * ramp(between, gate.near, gate.apart) * ramp(Math.max(ground[g + 1]!, ground[g + 2]!, ground[g + 3]!), gate.dark, gate.dark * 1.6));
  }
  if (hairy) for (let c = 0; c < may.length; c += 1) may[c] = Math.round(may[c]! * hairy[c]!);
  if (may.every((v) => v === 0)) return null;
  // The line drawn so far often runs outside the hair, with the ground between the strands taken along: the rim is where the
  // thing is whole. What has the ground's color and is joined to the outside goes, and then what is thin.
  const core = solid.slice(), queue: number[] = [], isGround = (i: number, c: number) => {
    const g = c * 5; if (!may[c]) return false;
    const most = 2 * ground[g + 4]! + 12;
    return isShorter(data[i * 4]! - ground[g + 1]!, data[i * 4 + 1]! - ground[g + 2]!, data[i * 4 + 2]! - ground[g + 3]!, known ? Math.min(most, 0.4 * Math.hypot(thing[g + 1]! - ground[g + 1]!, thing[g + 2]! - ground[g + 2]!, thing[g + 3]! - ground[g + 3]!)) : most);
  };
  /** The square a pixel lies in is not whole any more. */
  const across = Math.ceil(w / CALM_SIDE), left = whole.slice(), touch = (i: number, x: number) => { left[Math.floor((i - x) / w / CALM_SIDE) * across + Math.floor(x / CALM_SIDE)] = 0; };
  eachIn(calm, w, h, (from, end) => { for (let i = from; i < end; i += 1) if (inside[i] === 1) queue.push(i); });
  for (let k = 0; k < queue.length; k += 1) {
    const i = queue[k]!, x = i % w, y = (i - x) / w;
    if (!core[i] || !isGround(i, Math.floor(y / cell) * gw + Math.floor(x / cell))) continue;
    core[i] = 0; touch(i, x);
    if (x > 0) queue.push(i - 1); if (x < w - 1) queue.push(i + 1); if (y > 0) queue.push(i - w); if (y < h - 1) queue.push(i + w);
  }
  // What lies at most `r` steps inside goes, but for what is at most one more from the rest: all of it was met on the way or hangs together with that.
  const ring: number[] = [], back: number[] = [], seen = new Uint8Array(n);
  for (const i of queue) if (core[i] && solid[i] && !seen[i]) { seen[i] = 1; ring.push(i); }
  const spread = (list: number[], steps: number, isNext: (i: number) => boolean) => {
    for (let round = 1, from = 0; round < steps; round += 1) for (const to = list.length; from < to; from += 1) {
      const i = list[from]!, x = i % w;
      if (x > 0 && isNext(i - 1)) list.push(i - 1); if (x < w - 1 && isNext(i + 1)) list.push(i + 1); if (i >= w && isNext(i - w)) list.push(i - w); if (i + w < n && isNext(i + w)) list.push(i + w);
    }
  };
  spread(ring, r, (i) => { if (!core[i] || seen[i]) return false; seen[i] = 1; return true; });
  const isBroad = (i: number) => core[i] === 1 && seen[i] === 0;
  for (const i of ring) { const x = i % w; if ((x > 0 && isBroad(i - 1)) || (x < w - 1 && isBroad(i + 1)) || (i >= w && isBroad(i - w)) || (i + w < n && isBroad(i + w))) back.push(i); }
  for (const i of back) seen[i] = 2;
  spread(back, r + 1, (i) => { if (seen[i] === 2 || isBroad(i)) return false; seen[i] = 2; return true; });
  solid.set(core);
  for (const i of ring) if (seen[i] === 1) { solid[i] = 0; touch(i, i % w); }
  ({ inside, outside } = stepsInAndOut(solid, w, h, known ? null : farSquares(left, w, h, Math.max(span * 0.5, least * 2), most * 2)));
  // Where the thing itself has the ground's color deep inside, as a beard before dark leaves, no color tells the two apart.
  const alike = new Float32Array(gw * gh * 2);
  for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) {
    const i = y * w + x, c = Math.floor(y / cell) * gw + Math.floor(x / cell), g = c * 5;
    if (inside[i]! < span * 0.5 || !ground[g]) continue;
    alike[c * 2]! += 1;
    if (isShorter(data[i * 4]! - ground[g + 1]!, data[i * 4 + 1]! - ground[g + 2]!, data[i * 4 + 2]! - ground[g + 3]!, 2 * ground[g + 4]! + 10)) alike[c * 2 + 1]! += 1;
  }
  const twins = summed(alike, 2, gw, gh, around);
  for (let c = 0; c < may.length; c += 1) if (twins[c * 2]) may[c] = Math.round(may[c]! * (1 - ramp(twins[c * 2 + 1]! / twins[c * 2]!, gate.alike, gate.alike * 2)));
  // Which way the rim faces, per cell.
  const full = new Float32Array(gw * gh);
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (solid[y * w + x]) full[Math.floor(y / cell) * gw + Math.floor(x / cell)]! += 1;
  const even = summed(full, 1, gw, gh, 2);
  // Strands are thin and stand out from the rim: across them the color rises above what lies a few pixels to either side. A
  // line along the rim is a shadow or a tube, and what the ground has further out as well is its own grain.
  if (!known) for (let y = 0; y < h; y += step) for (let cx = 0, row = y * w, c = Math.floor(y / cell) * gw; cx < gw; cx += 1, c += 1) {
    if (!(holds[c]! & THINGS)) continue;
    // Only less than before is that deep.
    for (let i = row + firstAt(cx), end = row + Math.min(w, (cx + 1) * cell); i < end; i += step) if (take[i] === THINGS && inside[i]! <= least * 2) { take[i] = 0; holds[c]! |= CHANGED; }
  }
  if (!known) for (let c = 0; c < holds.length; c += 1) if (holds[c]! & CHANGED) addCell(things, c % gw, Math.floor(c / gw), take, THINGS, c * 5);
  const wide = known ? thing : meanOf(things, around * 2), signs = new Float32Array(gw * gh * 3), thin = new Uint8Array(n), each = new Float32Array(gw * gh), much = new Float32Array(gw * gh), loose = new Float32Array(gw * gh), ways = [r, r * 2].flatMap((k) => [[k, 1, 0], [k * w, 0, 1], [k * w + k, 0.7, 0.7], [k * w - k, -0.7, 0.7]] as const);
  let found = false;
  if (!known) {
    const beyond = new Float32Array(gw * gh * 2);
    const wayBy = Int32Array.from(ways, ([d]) => d), isAcross = new Uint8Array(ways.length);
    for (let cy = 0, c = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1, c += 1) {
      const g = c * 5, isTold = !!ground[g] && !!wide[g], isOpen = may[c]! > 0, x0 = Math.max(r * 2, cx * cell), x1 = Math.min(w - r * 2, (cx + 1) * cell), y1 = Math.min(h - r * 2, (cy + 1) * cell);
      const gr = ground[g + 1]!, gg = ground[g + 2]!, gb = ground[g + 3]!, dr = wide[g + 1]! - gr, dg = wide[g + 2]! - gg, db = wide[g + 3]! - gb, o = 1 / Math.max(900, dr * dr + dg * dg + db * db), rise = Math.max(GATE.ridge, 1.5 * ground[g + 4]! * Math.sqrt(o));
      const nx = even[cy * gw + Math.min(gw - 1, cx + 1)]! - even[cy * gw + Math.max(0, cx - 1)]!, ny = even[Math.min(gh - 1, cy + 1) * gw + cx]! - even[Math.max(0, cy - 1) * gw + cx]!, length = isTold ? Math.hypot(nx, ny) : 0;
      ways.forEach(([, ax, ay], k) => { isAcross[k] = length === 0 || Math.abs(ax * nx + ay * ny) < 0.55 * length ? 1 : 0; });
      let rim = 0, near = 0, strands = 0, far = 0, grains = 0;
      for (let y = Math.max(r * 2, cy * cell); y < y1; y += 1) for (let x = x0, i = y * w + x; x < x1; x += 1, i += 1) {
        const off = outside[i]!;
        if (off === 0) { if (inside[i] === 1) rim += 1; continue; }
        if (!isTold || off <= 2 || off > most * 2) continue;
        // Its own grain is read in every fourth pixel, and strands only where they could be told.
        const isNear = off <= most;
        if (isNear) { if (!isOpen) continue; near += 1; } else { if (((x | y) & 1) === 1) continue; far += 1; }
        const own = ((data[i * 4]! - gr) * dr + (data[i * 4 + 1]! - gg) * dg + (data[i * 4 + 2]! - gb) * db) * o;
        // Darker or lighter than the thing itself is a shadow or a glint, no hair.
        if (own < rise || own > GATE.over) continue;
        for (let k = 0; k < wayBy.length; k += 1) {
          const d = wayBy[k]!, p = (i - d) * 4, q = (i + d) * 4;
          if (own - Math.max(((data[p]! - gr) * dr + (data[p + 1]! - gg) * dg + (data[p + 2]! - gb) * db) * o, ((data[q]! - gr) * dr + (data[q + 1]! - gg) * dg + (data[q + 2]! - gb) * db) * o) <= rise) continue;
          if (!isNear) grains += 1; else if (isAcross[k]) { strands += 1; thin[i] = 1; } else continue;
          break;
        }
      }
      signs[c * 3] = rim; signs[c * 3 + 1] = near; signs[c * 3 + 2] = strands; beyond[c * 2] = far; beyond[c * 2 + 1] = grains;
    }
    // Each strand by itself, counted where it begins.
    const fours = new DataView(thin.buffer);
    for (let start = 0; start < n; start += 1) {
      while (start + 4 <= n && fours.getInt32(start) === 0) start += 4;
      if (start >= n || thin[start] !== 1) continue;
      const line = [start]; thin[start] = 2;
      for (let k = 0; k < line.length; k += 1) for (const d of [1, w - 1, w, w + 1, -1, 1 - w, -w, -w - 1]) if (thin[line[k]! + d] === 1) { thin[line[k]! + d] = 2; line.push(line[k]! + d); }
      if (line.length >= r * 3) each[Math.floor(Math.floor(start / w) / cell) * gw + Math.floor(start % w / cell)]! += 1;
    }
    const told = summed(signs, 3, gw, gh, round), grain = summed(beyond, 2, gw, gh, around * 2);
    for (let c = 0; c < much.length; c += 1) if (may[c] && told[c * 3]! > 0) {
      const strands = told[c * 3 + 2]! - (grain[c * 2]! ? 3 * grain[c * 2 + 1]! / grain[c * 2]! * told[c * 3 + 1]! : 0);
      much[c] = may[c]! / 255 * ramp(strands / told[c * 3]!, GATE.few, GATE.many) * ramp(strands / r, GATE.least, GATE.least * 2);
      loose[c] = may[c]! / 255 * ramp(strands / told[c * 3]!, GATE.few * GATE.loose, GATE.many * GATE.loose) * ramp(strands / r, GATE.least * GATE.loose, GATE.least * 2 * GATE.loose);
      if (much[c]! > 0) found = true;
    }
  } else {
    // Strands and the gaps between them, on both sides of the rim.
    const lines = new Float32Array(gw * gh * 2);
    for (let y = r * 2; y < h - r * 2; y += 1) for (let x = r * 2; x < w - r * 2; x += 1) {
      const i = y * w + x, c = Math.floor(y / cell) * gw + Math.floor(x / cell), g = c * 5;
      if (solid[i] && inside[i] === 1) lines[c * 2]! += 1;
      if (!may[c] || !wide[g] || (solid[i] ? inside[i]! > most : outside[i]! > most)) continue;
      const gr = ground[g + 1]!, gg = ground[g + 2]!, gb = ground[g + 3]!, dr = wide[g + 1]! - gr, dg = wide[g + 2]! - gg, db = wide[g + 3]! - gb, o = 1 / Math.max(900, dr * dr + dg * dg + db * db);
      const on = sign === 'mask' ? (p: number) => kept[p]! / 255 : (p: number) => ((data[p * 4]! - gr) * dr + (data[p * 4 + 1]! - gg) * dg + (data[p * 4 + 2]! - gb) * db) * o;
      const own = on(i), rise = sign === 'mask' ? GATE.ridge : Math.max(GATE.ridge, 1.5 * ground[g + 4]! * Math.sqrt(o));
      if (own > GATE.over) continue;
      for (const [d] of ways) {
        const a = on(i - d), b = on(i + d);
        if (own - Math.max(a, b) <= rise && (own > 0.75 || Math.min(a, b) - own <= rise)) continue;
        lines[c * 2 + 1]! += 1; break;
      }
    }
    const told = summed(lines, 2, gw, gh, round);
    for (let c = 0; c < much.length; c += 1) if (may[c] && told[c * 2]! > 0) { much[c] = may[c]! / 255 * ramp(told[c * 2 + 1]! / told[c * 2]!, KNOWN.few, KNOWN.many) * ramp(told[c * 2 + 1]! / r, GATE.least, GATE.least * 2); loose[c] = much[c]!; if (much[c]! > 0) found = true; }
  }
  if (!found || (!known && !keepHairy(much, each, signs, gw, gh, r, Math.ceil(long * 0.05 / cell)))) return null;
  // A stretch of hair ends where the last strands do.
  for (let c = 0, at = Array.from(much.keys()).filter((o) => much[o]! > 0); c < at.length; c += 1) {
    const o = at[c]!, x = o % gw, y = (o - x) / gw; much[o] = loose[o]!;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(gh - 1, y + 1); yy += 1) for (let xx = Math.max(0, x - 1); xx <= Math.min(gw - 1, x + 1); xx += 1) { const p = yy * gw + xx; if (loose[p] && !much[p]) { much[p] = loose[p]!; at.push(p); } }
  }
  // Hair reaches as far in as out: the whole depth of the rim goes the same way.
  for (const [step, line, count] of [[1, gw, gh], [gw, 1, gw]] as const) {
    const from = much.slice(), length = step === 1 ? gw : gh, reach = Math.round(most * GATE.wide / cell);
    for (let l = 0; l < count; l += 1) for (let k = 0; k < length; k += 1) { let top = 0; for (let o = Math.max(0, k - reach); o <= Math.min(length - 1, k + reach); o += 1) top = Math.max(top, from[l * line + o * step]!); much[l * line + k * step] = top; }
  }
  // Evened out, so that one way passes into the other unseen. Where a person's ground is only half to be trusted, it goes half the way: a glint on a hair is no gap.
  const soft = summed(much, 1, gw, gh, GATE.smooth), side = (GATE.smooth * 2 + 1) ** 2;
  for (let c = 0; c < much.length; c += 1) much[c] = may[c] ? soft[c]! / side * (hairy ? may[c]! / 255 : 1) : 0;
  // Left out before, but asked for from here on.
  if (!known) ({ inside, outside } = stepsInAndOut(solid, w, h));
  return { ...part, known, most, haze: long * MOST * (known ? DEPTH.known : holdsStrands(part) ? DEPTH.haze : 0), cell, gw, gh, ground, thing, inside, outside, much: summed(much, 1, gw, gh, 1).map((v) => clamp(v / 9 * 1.15)) };
}

/** Whether a cut-out is hair or fur on the whole, by its shares alone: half-covered strands and gaps to the length of its rim. Of the products the most, berries on a plate, has 0.37. */
function holdsStrands({ h, kept, long, w, whole }: Pick<Part, 'h' | 'kept' | 'long' | 'w' | 'whole'>): boolean {
  const r = Math.max(3, Math.round(long * 0.0016)), half = (v: number) => v > 25 && v < 230;
  let rim = 0, strands = 0;
  eachIn(r <= CALM_SIDE ? calmSquares(whole, w, h) : new Uint8Array(whole.length), w, h, (from, end, y) => {
    if (y < r * 2 || y >= h - r * 2) return;
    for (let i = Math.max(from, y * w + r * 2), to = Math.min(end, (y + 1) * w - r * 2); i < to; i += 1) {
      const v = kept[i]!;
      if (v >= 128 && (kept[i - 1]! < 128 || kept[i + 1]! < 128 || kept[i - w]! < 128 || kept[i + w]! < 128)) rim += 1;
      for (let k = 0, d = r; k < 4; k += 1, d = k === 1 ? r * w : k === 2 ? r * w + r : r * w - r) {
        const a = kept[i - d]!, b = kept[i + d]!, most = a > b ? a : b;
        if (v - most <= 40 && (a < b ? a : b) - v <= 40) continue;
        if (half(v) || half(most)) strands += 1;
        break;
      }
    }
  });
  return strands > KNOWN.hairy * r * rim;
}

/** Shuts every stretch that holds no hair: that has several strands, a notch or a cord one or two. Small stretches of two or more count together with their neighbors, and one strand opens beside hair. False when none is left. */
function keepHairy(much: Float32Array, each: Float32Array, signs: Float32Array, gw: number, gh: number, r: number, near: number): boolean {
  const seen = new Uint8Array(much.length), all: { readonly at: number[]; readonly strands: number; readonly long: number; hair: boolean }[] = [];
  for (let start = 0; start < much.length; start += 1) {
    if (!much[start] || seen[start]) continue;
    const at = [start]; seen[start] = 1;
    let strands = 0, long = 0;
    for (let k = 0; k < at.length; k += 1) {
      const c = at[k]!, x = c % gw, y = (c - x) / gw; strands += each[c]!; long += signs[c * 3 + 2]! / r;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(gh - 1, y + 1); yy += 1) for (let xx = Math.max(0, x - 1); xx <= Math.min(gw - 1, x + 1); xx += 1) { const o = yy * gw + xx; if (much[o] && !seen[o]) { seen[o] = 1; at.push(o); } }
    }
    if (strands >= 1 && long >= 15) all.push({ at, strands, long, hair: strands >= 5 && long >= 40 }); else for (const c of at) much[c] = 0;
  }
  const beside = (a: readonly number[], b: readonly number[]) => a.some((c) => b.some((o) => Math.abs(o % gw - c % gw) <= near && Math.abs(Math.floor(o / gw) - Math.floor(c / gw)) <= near));
  const few = all.filter(({ hair, strands }) => !hair && strands >= 2), pairs = few.flatMap((one, k) => few.slice(k + 1).filter((other) => one.strands + other.strands >= 5 && one.long + other.long >= 35 && beside(one.at, other.at)).flatMap((other) => [one, other]));
  for (const one of pairs) one.hair = true;
  const sure = all.filter(({ hair }) => hair);
  for (const { at, hair } of all) if (!hair && !sure.some((one) => beside(at, one.at))) for (const c of at) much[c] = 0;
  return sure.length > 0;
}

const leastBand = (long: number) => Math.max(2, Math.round(LEAST + long / 1024 * 0.8));

/** What cells say, between their middles. */
function smoothly({ cell, gh, gw }: Pick<Rim, 'cell' | 'gh' | 'gw'>, cells: Float32Array | Uint8Array, x: number, y: number, size = 1, c = 0): number {
  const gx = Math.max(0, Math.min(gw - 1, x / cell - 0.5)), gy = Math.max(0, Math.min(gh - 1, y / cell - 0.5)), x0 = gx | 0, y0 = gy | 0, x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1), fx = gx - x0, fy = gy - y0;
  return (cells[(y0 * gw + x0) * size + c]! * (1 - fx) + cells[(y0 * gw + x1) * size + c]! * fx) * (1 - fy) + (cells[(y1 * gw + x0) * size + c]! * (1 - fx) + cells[(y1 * gw + x1) * size + c]! * fx) * fy;
}

/** Surely ground, open, surely the thing. The open band is as wide as the rim is soft: how far out other colors than the ground's still lie, and how far in the ground still shows. */
function zonesOf(rim: Rim): Uint8Array {
  const { cell, data, gh, ground, gw, h, haze, inside, kept, long, most, much, outside, thing, w } = rim, least = leastBand(long), span = Math.min(250, Math.round(long * MOST));
  const wide = most + 1, counts = new Uint16Array(gw * gh * wide * 2), zone = new Uint8Array(w * h), near = summed(much, 1, gw, gh, Math.ceil(48 / cell));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const c = Math.floor(y / cell) * gw + Math.floor(x / cell); if (!near[c]) continue;
    const i = y * w + x, out = outside[i]! > 0, d = out ? outside[i]! : inside[i]!, g = c * 5;
    if (d <= 1 || d > span + (most - span) * (1 - ramp(ground[g + 4]!, DEPTH.even, DEPTH.uneven))) continue;
    let says = kept[i]! > 10 && kept[i]! < 245;
    if (!says && ground[g] && thing[g]) {
      const r = data[i * 4]!, gr = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
      const toGround = Math.hypot(r - ground[g + 1]!, gr - ground[g + 2]!, b - ground[g + 3]!), toThing = Math.hypot(r - thing[g + 1]!, gr - thing[g + 2]!, b - thing[g + 3]!);
      says = out ? toGround > 2.6 * ground[g + 4]! + 10 && toThing < toGround * 1.6 : toGround < DEPTH.same * ground[g + 4]! + DEPTH.slack && toThing > 2 * toGround || d < haze && toThing > toGround;
    }
    if (says) counts[(c * 2 + (out ? 0 : 1)) * wide + d]! += 1;
  }
  const reach = [new Float32Array(gw * gh), new Float32Array(gw * gh)] as const;
  for (let c = 0; c < gw * gh; c += 1) for (const side of [0, 1] as const) {
    const from = (c * 2 + side) * wide;
    let all = 0; for (let d = 0; d <= most; d += 1) all += counts[from + d]!;
    if (all < Math.max(4, cell * 0.6)) continue;
    // But for the last few of them.
    let left = all * 0.06, d = most; while (d > 0 && left >= counts[from + d]!) { left -= counts[from + d]!; d -= 1; }
    const y = Math.floor(c / gw), x = c - y * gw, far = Math.ceil(d / cell) + 1;
    for (let yy = Math.max(0, y - far); yy <= Math.min(gh - 1, y + far); yy += 1) for (let xx = Math.max(0, x - far); xx <= Math.min(gw - 1, x + far); xx += 1) if (Math.hypot(xx - x, yy - y) <= far && reach[side][yy * gw + xx]! < d) reach[side][yy * gw + xx] = d;
  }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, c = Math.floor(y / cell) * gw + Math.floor(x / cell);
    if (!near[c]) zone[i] = outside[i]! > 0 ? GROUND : THING;
    else zone[i] = outside[i]! > 0 ? outside[i]! > Math.max(least, reach[0][c]! * 1.15 + 3) ? GROUND : OPEN : inside[i]! > Math.max(least, reach[1][c]! * 1.1 + 2) ? THING : OPEN;
  }
  if (rim.known) openGapsInside(rim, zone, span);
  return zone;
}

/** A gap between curls may lie deeper than the band round it is open: what has the ground's color there, or a mix of it with the thing's, is no sure thing. */
function openGapsInside({ cell, data, ground, gw, h, inside, much, thing, w }: Rim, zone: Uint8Array, span: number): void {
  const gaps: number[] = [];
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    if (zone[i] !== THING || inside[i]! > span) continue;
    const c = Math.floor(y / cell) * gw + Math.floor(x / cell), g = c * 5; if (!much[c] || !ground[g] || !thing[g]) continue;
    const dr = thing[g + 1]! - ground[g + 1]!, dg = thing[g + 2]! - ground[g + 2]!, db = thing[g + 3]! - ground[g + 3]!, r = data[i * 4]! - ground[g + 1]!, gr = data[i * 4 + 1]! - ground[g + 2]!, b = data[i * 4 + 2]! - ground[g + 3]!, long = dr * dr + dg * dg + db * db, m = (r * dr + gr * dg + b * db) / long;
    if (Math.hypot(r, gr, b) < DEPTH.same * ground[g + 4]! + DEPTH.slack || (m < GAP.mix && Math.hypot(r - m * dr, gr - m * dg, b - m * db) < GAP.off * Math.sqrt(long))) gaps.push(i);
  }
  for (const i of gaps) { const x = i % w, y = (i - x) / w; for (let yy = Math.max(0, y - GAP.wide); yy <= Math.min(h - 1, y + GAP.wide); yy += 1) for (let xx = Math.max(0, x - GAP.wide); xx <= Math.min(w - 1, x + GAP.wide); xx += 1) if (zone[yy * w + xx] === THING) zone[yy * w + xx] = OPEN; }
}

/** Each open pixel by itself: the mix of the ground beside it and a color of the thing, met on straight lines from there, that explains it best, and how far that can be trusted. */
function readShares(rim: Rim, zone: Uint8Array): { readonly share: Float32Array; readonly trust: Float32Array } {
  const { data, ground, h, kept, w } = rim, n = w * h, RAYS = 6, TURNS = 9, share = new Float32Array(n), trust = new Float32Array(n), toThing = stepsTo(zone, THING, w, h);
  const across = Array.from({ length: RAYS * TURNS }, (_, k) => Math.cos(k / TURNS * 2 * Math.PI / RAYS)), down = Array.from({ length: RAYS * TURNS }, (_, k) => Math.sin(k / TURNS * 2 * Math.PI / RAYS));
  for (let i = 0; i < n; i += 1) {
    if (zone[i] !== OPEN) { share[i] = zone[i]! / 2; continue; }
    const x = i % w, y = (i - x) / w, turn = (x % 3) + (y % 3) * 3, line = clamp((kept[i]! / 255 - 0.5) * 4 + 0.5);
    share[i] = line; trust[i] = SOLVE.floor;
    if (!smoothly(rim, rim.much, x, y)) continue;
    const br = LINEAR[Math.round(smoothly(rim, ground, x, y, 5, 1))]!, bg = LINEAR[Math.round(smoothly(rim, ground, x, y, 5, 2))]!, bb = LINEAR[Math.round(smoothly(rim, ground, x, y, 5, 3))]!;
    const r = LINEAR[data[i * 4]!]!, g = LINEAR[data[i * 4 + 1]!]!, b = LINEAR[data[i * 4 + 2]!]!, rr = Math.sqrt(r), rg = Math.sqrt(g), rb = Math.sqrt(b);
    let best = Infinity, off = 0, apart = 0, mix = 0;
    for (let ray = 0; ray < RAYS; ray += 1) {
      const dx = across[ray * TURNS + turn]!, dy = down[ray * TURNS + turn]!;
      let free = toThing[i]!;
      for (let step = Math.max(1, Math.ceil((free - 2) / 1.4143)); step <= 300; step += Math.max(1, Math.ceil((free - 2) / 1.4143))) {
        const px = Math.round(x + dx * step), py = Math.round(y + dy * step); if (px < 0 || py < 0 || px >= w || py >= h) break;
        const p = py * w + px; free = toThing[p]!;
        if (free) continue;
        // Two pixels further in the thing is surely itself.
        const deep = Math.min(h - 1, Math.max(0, Math.round(py + dy * 2))) * w + Math.min(w - 1, Math.max(0, Math.round(px + dx * 2))), q = (zone[deep] === THING ? deep : p) * 4;
        const dr = LINEAR[data[q]!]! - br, dg = LINEAR[data[q + 1]!]! - bg, db = LINEAR[data[q + 2]!]! - bb, length = dr * dr + dg * dg + db * db;
        if (length < 1e-5) break;
        const m = clamp(((r - br) * dr + (g - bg) * dg + (b - bb) * db) / length), u = rr - Math.sqrt(br + m * dr), v = rg - Math.sqrt(bg + m * dg), z = rb - Math.sqrt(bb + m * db), miss = Math.sqrt(u * u + v * v + z * z), cost = miss + SOLVE.far * step;
        if (cost < best) { best = cost; off = miss; apart = length; mix = m; }
        break;
      }
    }
    if (best === Infinity) continue;
    const own = Math.exp(-((off / SOLVE.off) ** 2)) * Math.min(1, Math.sqrt(apart) / SOLVE.clear), rest = SOLVE.floor * (1 - own);
    trust[i] = own + rest; share[i] = (mix * own + line * rest) / (own + rest);
  }
  return { share, trust };
}

interface Level { readonly w: number; readonly h: number; readonly rgb: Float32Array; readonly zone: Uint8Array; readonly prior: Float32Array; readonly trust: Float32Array }

function coarser(from: Level): Level {
  const w = Math.ceil(from.w / 2), h = Math.ceil(from.h / 2), rgb = new Float32Array(w * h * 3), zone = new Uint8Array(w * h), prior = new Float32Array(w * h), trust = new Float32Array(w * h);
  for (let y = 0, at = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, at += 1) {
    const x1 = Math.min(from.w - 1, x * 2 + 1), y1 = Math.min(from.h - 1, y * 2 + 1), a = y * 2 * from.w + x * 2, b = y * 2 * from.w + x1, c = y1 * from.w + x * 2, d = y1 * from.w + x1, z = from.zone[a]!;
    for (let k = 0; k < 3; k += 1) rgb[at * 3 + k] = (from.rgb[a * 3 + k]! + from.rgb[b * 3 + k]! + from.rgb[c * 3 + k]! + from.rgb[d * 3 + k]!) / 4;
    zone[at] = z === from.zone[b] && z === from.zone[c] && z === from.zone[d] ? z : OPEN;
    prior[at] = (from.prior[a]! + from.prior[b]! + from.prior[c]! + from.prior[d]!) / 4;
    trust[at] = Math.min(from.trust[a]!, from.trust[b]!, from.trust[c]!, from.trust[d]!);
  }
  return { w, h, rgb, zone, prior, trust };
}

/** Solves one level by conjugate gradients; `share` holds the first guess, and the sure zones' values. */
function solve({ h, prior, rgb, trust, w, zone }: Level, share: Float32Array, steps: number): void {
  const slot = new Int32Array(w * h).fill(-1), open: number[] = [], windows: number[] = [], seen = new Uint8Array(w * h);
  for (let i = 0; i < zone.length; i += 1) if (zone[i] === OPEN) { slot[i] = open.length; open.push(i); }
  if (!open.length) return;
  for (const i of open) { const x = i % w, y = (i - x) / w;
    for (let yy = Math.max(1, y - 1); yy <= Math.min(h - 2, y + 1); yy += 1) for (let xx = Math.max(1, x - 1); xx <= Math.min(w - 2, x + 1); xx += 1) { const k = yy * w + xx; if (!seen[k]) { seen[k] = 1; windows.push(k); } } }
  const nine = [-w - 1, -w, -w + 1, -1, 0, 1, w - 1, w, w + 1], n = open.length, m = windows.length;
  // Mean color, and the inverse of the colors' spread, per window.
  const mean = new Float32Array(m * 3), inverse = new Float32Array(m * 6), weight = new Float64Array(n), pull = new Float64Array(n);
  for (let q = 0; q < m; q += 1) {
    const k = windows[q]!, t = q * 6;
    let r = 0, g = 0, b = 0, rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0;
    for (let e = 0; e < 9; e += 1) { const p = (k + nine[e]!) * 3, u = rgb[p]!, v = rgb[p + 1]!, z = rgb[p + 2]!; r += u; g += v; b += z; rr += u * u; rg += u * v; rb += u * z; gg += v * v; gb += v * z; bb += z * z; }
    r /= 9; g /= 9; b /= 9;
    const a00 = rr / 9 - r * r + SOLVE.epsilon, a01 = rg / 9 - r * g, a02 = rb / 9 - r * b, a11 = gg / 9 - g * g + SOLVE.epsilon, a12 = gb / 9 - g * b, a22 = bb / 9 - b * b + SOLVE.epsilon;
    const c00 = a11 * a22 - a12 * a12, c01 = a02 * a12 - a01 * a22, c02 = a01 * a12 - a02 * a11, o = 1 / (a00 * c00 + a01 * c01 + a02 * c02);
    mean[q * 3] = r; mean[q * 3 + 1] = g; mean[q * 3 + 2] = b;
    inverse[t] = c00 * o; inverse[t + 1] = c01 * o; inverse[t + 2] = c02 * o; inverse[t + 3] = (a00 * a22 - a02 * a02) * o; inverse[t + 4] = (a01 * a02 - a00 * a12) * o; inverse[t + 5] = (a00 * a11 - a01 * a01) * o;
    for (let e = 0; e < 9; e += 1) { const i = k + nine[e]!, s = slot[i]!; if (s < 0) continue;
      const u = rgb[i * 3]! - r, v = rgb[i * 3 + 1]! - g, z = rgb[i * 3 + 2]! - b;
      weight[s]! += 1 - (1 + inverse[t]! * u * u + inverse[t + 3]! * v * v + inverse[t + 5]! * z * z + 2 * (inverse[t + 1]! * u * v + inverse[t + 2]! * u * z + inverse[t + 4]! * v * z)) / 9; }
  }
  for (let s = 0; s < n; s += 1) { pull[s] = SOLVE.prior * trust[open[s]!]!; weight[s]! += pull[s]!; }
  /** What the color lines say against the shares `p`, per open pixel. */
  const apply = (p: Float32Array, out: Float64Array) => {
    out.fill(0);
    for (let q = 0; q < m; q += 1) {
      const k = windows[q]!, t = q * 6, mr = mean[q * 3]!, mg = mean[q * 3 + 1]!, mb = mean[q * 3 + 2]!;
      let sum = 0, cr = 0, cg = 0, cb = 0;
      for (let row = k - w; row <= k + w; row += w) for (let i = row - 1; i <= row + 1; i += 1) { const v = p[i]!; if (v === 0) continue; sum += v; cr += v * rgb[i * 3]!; cg += v * rgb[i * 3 + 1]!; cb += v * rgb[i * 3 + 2]!; }
      cr = (cr - sum * mr) / 9; cg = (cg - sum * mg) / 9; cb = (cb - sum * mb) / 9; sum /= 9;
      const ar = inverse[t]! * cr + inverse[t + 1]! * cg + inverse[t + 2]! * cb, ag = inverse[t + 1]! * cr + inverse[t + 3]! * cg + inverse[t + 4]! * cb, ab = inverse[t + 2]! * cr + inverse[t + 4]! * cg + inverse[t + 5]! * cb, base = sum - ar * mr - ag * mg - ab * mb;
      for (let row = k - w; row <= k + w; row += w) for (let i = row - 1; i <= row + 1; i += 1) { const s = slot[i]!; if (s >= 0) out[s]! += p[i]! - ar * rgb[i * 3]! - ag * rgb[i * 3 + 1]! - ab * rgb[i * 3 + 2]! - base; }
    }
    for (let s = 0; s < n; s += 1) out[s]! += pull[s]! * p[open[s]!]!;
  };
  const rest = new Float64Array(n), way = new Float32Array(w * h), turned = new Float64Array(n), eased = new Float64Array(n);
  apply(share, rest);
  let much = 0;
  for (let s = 0; s < n; s += 1) { rest[s] = pull[s]! * prior[open[s]!]! - rest[s]!; eased[s] = rest[s]! / (weight[s]! + 1e-6); way[open[s]!] = eased[s]!; much += rest[s]! * eased[s]!; }
  const first = much;
  for (let step = 0; step < steps && much > first * 1e-6 && much > 1e-9; step += 1) {
    apply(way, turned);
    let along = 0, next = 0;
    for (let s = 0; s < n; s += 1) along += way[open[s]!]! * turned[s]!;
    if (!(along > 0)) break;
    const go = much / along;
    for (let s = 0; s < n; s += 1) { share[open[s]!]! += go * way[open[s]!]!; rest[s]! -= go * turned[s]!; eased[s] = rest[s]! / (weight[s]! + 1e-6); next += rest[s]! * eased[s]!; }
    const keep = next / much; much = next;
    for (let s = 0; s < n; s += 1) { const i = open[s]!; way[i] = eased[s]! + keep * way[i]!; }
  }
  for (const i of open) share[i] = clamp(share[i]!);
}

/** From coarse to fine, so that a share finds its way across a wide band in few steps. */
function solveDown(level: Level, depth = 0): Float32Array {
  const { h, prior, rgb, w, zone } = level, share = new Float32Array(w * h);
  if (depth < 2 && Math.min(w, h) > 32) {
    const small = coarser(level), lines = linesOf(small, solveDown(small, depth + 1));
    for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) share[i] = zone[i] === OPEN ? readLine(lines, small.w, small.h, x / 2 - 0.25, y / 2 - 0.25, rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!) : zone[i]! / 2;
  } else share.set(prior);
  solve(level, share, SOLVE.steps[2 - depth]!);
  return share;
}

/** The squares of a picture that hold something `take` names, with what lies round it. */
function* squares(w: number, h: number, tile: number, overlap: number, take: (i: number) => boolean) {
  for (let ty = 0; ty < h; ty += tile) for (let tx = 0; tx < w; tx += tile) {
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = ty; y < Math.min(h, ty + tile); y += 1) for (let x = tx; x < Math.min(w, tx + tile); x += 1) if (take(y * w + x)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (x1 < 0) continue;
    const left = Math.max(0, x0 - overlap), top = Math.max(0, y0 - overlap);
    yield { x0, x1, y0, y1, left, top, w: Math.min(w, x1 + overlap + 1) - left, h: Math.min(h, y1 + overlap + 1) - top };
  }
}

/** The shares, and for a large photo the lines to read them by at its full size. */
function solved({ by, data, h, w }: Rim, zone: Uint8Array, prior: Float32Array, trust: Float32Array): { readonly share: Float32Array; readonly lines: Float32Array | null } {
  const out = prior.slice(), lines = by > 1 ? new Float32Array(w * h * 4) : null;
  for (const part of squares(w, h, SOLVE.tile, SOLVE.overlap, (i) => zone[i] === OPEN)) {
    const size = part.w * part.h, rgb = new Float32Array(size * 3), own = new Uint8Array(size), before = new Float32Array(size), sure = new Float32Array(size);
    for (let y = 0, at = 0; y < part.h; y += 1) for (let x = 0, i = (y + part.top) * w + part.left; x < part.w; x += 1, i += 1, at += 1) {
      rgb[at * 3] = EVEN[data[i * 4]!]!; rgb[at * 3 + 1] = EVEN[data[i * 4 + 1]!]!; rgb[at * 3 + 2] = EVEN[data[i * 4 + 2]!]!; own[at] = zone[i]!; before[at] = prior[i]!; sure[at] = zone[i] === OPEN ? trust[i]! : 1;
    }
    const share = solveDown({ w: part.w, h: part.h, rgb, zone: own, prior: before, trust: sure }), slopes = lines && linesOf({ w: part.w, h: part.h, rgb, zone: own }, share);
    for (let y = part.y0; y <= part.y1; y += 1) {
      const from = (y - part.top) * part.w - part.left;
      for (let x = part.x0; x <= part.x1; x += 1) if (zone[y * w + x] === OPEN) out[y * w + x] = share[from + x]!;
      if (lines && slopes) lines.set(slopes.subarray((from + part.x0) * 4, (from + part.x1 + 1) * 4), (y * w + part.x0) * 4);
    }
  }
  return { share: out, lines };
}

/** A cut-out's mask, 0 to 255, with its single strands; the same mask where it has none that can be told. `hair`: where the people model saw it. */
export function keepStrands(mask: Uint8Array, photo: Photo, hair: HairMap | null = null): Uint8Array {
  const part = partOf(mask, photo), rim = part && findRim(part, photo, hair ? 'person' : 'photo', hair);
  if (!rim) return mask;
  const { by, h, left, long, much, top, w } = rim, { data, width } = photo, zone = zonesOf(rim), { share: prior, trust } = readShares(rim, zone), { lines, share } = solved(rim, zone, prior, trust), out = mask.slice();
  const joined = joinedTo(zone, share, w, h), off = (1 - 1 / by) / 2, patches = hair ? patchesOf(rim, zone, share) : null;
  eachHairy(rim, (x, y) => {
    const sx = x / by, sy = y / by, k = (sy | 0) * w + (sx | 0), part = smoothly(rim, much, sx + 0.5 / by, sy + 0.5 / by);
    if (part === 0) return;
    const i = (y + top) * width + x + left, p = i * 4;
    let own = joined[k] ? share[k]! : 0;
    if (lines && zone[k] === OPEN) own = !joined[k] ? 0 : readLine(lines, w, h, sx - off, sy - off, EVEN[data[p]!]!, EVEN[data[p + 1]!]!, EVEN[data[p + 2]!]!);
    // A ground that is not quite calm has marks of its own, which are no hair.
    let value = own * 255;
    if (own > 0 && own < 1) {
      const rough = Math.max(0, smoothly(rim, rim.ground, sx, sy, 5, 4) - 7), none = SOLVE.crisp + (hair ? Math.min(SOLVE.most, SOLVE.known * rough) : SOLVE.marks * rough) + (patches ? patches[k]! : 0), deep = hair ? ramp(rim.inside[k]!, GLINT.from * long, GLINT.to * long) : 0, full = SOLVE.crisp + (deep && GLINT.much * deep * glints(rim, sx, sy));
      value = clamp((own - none) / Math.max(0.1, 1 - none - full)) * 255;
    }
    out[i] = Math.round(mask[i]! + (value - mask[i]!) * part);
  });
  return out;
}

/** How far the thing's own color goes to and fro, as a share of what lies between it and the ground, beyond what `plain` hair has. */
function glints(rim: Rim, x: number, y: number): number {
  const { ground, thing } = rim, at = (cells: Float32Array, c: number) => smoothly(rim, cells, x, y, 5, c);
  const between = Math.hypot(at(thing, 1) - at(ground, 1), at(thing, 2) - at(ground, 2), at(thing, 3) - at(ground, 3));
  return Math.min(GLINT.most, Math.max(0, at(thing, 4) / Math.max(40, between) - GLINT.plain));
}

/** Per pixel the faint share that a wide, even patch away from the thing has: a hair is thin, so that is a mark of the ground. */
function patchesOf({ h, kept, long, w }: Rim, zone: Uint8Array, share: Float32Array): Float32Array {
  const around = Math.max(3, Math.round(long * 0.0016)) * PATCH.around, toThing = stepsTo(zone, THING, w, h), low = share.slice();
  const slide = (most: boolean) => {
    for (const [lines, length, stride, next] of [[h, w, 1, w], [w, h, w, 1]] as const) {
      const from = new Float32Array(length), at = new Int32Array(length);
      for (let line = 0; line < lines; line += 1) {
        const o = line * next; let first = 0, last = 0;
        for (let k = 0; k < length; k += 1) from[k] = most ? -low[o + k * stride]! : low[o + k * stride]!;
        for (let k = 0; k < length + around; k += 1) {
          if (k < length) { while (last > first && from[at[last - 1]!]! >= from[k]!) last -= 1; at[last] = k; last += 1; }
          if (k < around) continue;
          if (at[first]! < k - 2 * around) first += 1;
          low[o + (k - around) * stride] = most ? -from[at[first]!]! : from[at[first]!]!;
        }
      }
    }
  };
  slide(false); slide(true);
  for (let i = 0; i < low.length; i += 1) low[i] = zone[i] === OPEN ? Math.max(0, low[i]! - PATCH.line * kept[i]! / 255) * (1 - ramp(low[i]!, PATCH.most, PATCH.most * 1.5)) * ramp(toThing[i]!, around * PATCH.out, around * PATCH.out * 2) : 0;
  return low;
}

/** 1 where the thing is, or something that hangs together with it: a grain of sand beside a paw is no hair. */
function joinedTo(zone: Uint8Array, share: Float32Array, w: number, h: number): Uint8Array {
  const joined = new Uint8Array(zone.length), queue: number[] = [];
  for (let i = 0; i < zone.length; i += 1) if (zone[i] === THING) joined[i] = 1;
  const reach = (i: number) => {
    const x = i % w, y = (i - x) / w;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy += 1) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx += 1) { const p = yy * w + xx; if (!joined[p] && zone[p] === OPEN) { joined[p] = 1; if (share[p]! > SOLVE.joined) queue.push(p); } }
  };
  for (let i = 0; i < zone.length; i += 1) if (zone[i] === THING && (zone[i - 1] === OPEN || zone[i + 1] === OPEN || zone[i - w] === OPEN || zone[i + w] === OPEN)) reach(i);
  for (let k = 0; k < queue.length; k += 1) reach(queue[k]!);
  return joined;
}

/** Every pixel of the photo, counted from the part's corner, in the cells the strands' way reaches. */
function eachHairy({ by, cell, gh, gw, h, much, w }: Rim, take: (x: number, y: number) => void): void {
  const near = summed(much, 1, gw, gh, 1), side = cell * by;
  for (let c = 0; c < near.length; c += 1) {
    if (near[c]! < 1e-6) continue;
    const cx = c % gw, cy = (c - cx) / gw;
    for (let y = cy * side; y < Math.min(h * by, (cy + 1) * side); y += 1) for (let x = cx * side; x < Math.min(w * by, (cx + 1) * side); x += 1) take(x, y);
  }
}

/** Per pixel the line that gives the share from the color round about: three slopes and a base. */
function linesOf({ h, rgb, w, zone }: Pick<Level, 'w' | 'h' | 'rgb' | 'zone'>, share: Float32Array): Float32Array {
  const raw = new Float32Array(w * h * 4), out = new Float32Array(w * h * 4), has = new Uint8Array(w * h), e = SOLVE.slack;
  for (let i = 0; i < share.length; i += 1) out[i * 4 + 3] = share[i]!;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const k = y * w + x; if (zone[k] !== OPEN && zone[k - 1] !== OPEN && zone[k + 1] !== OPEN && zone[k - w] !== OPEN && zone[k + w] !== OPEN) continue;
    let r = 0, g = 0, b = 0, rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0, s = 0, sr = 0, sg = 0, sb = 0;
    for (let row = k - w; row <= k + w; row += w) for (let i = row - 1; i <= row + 1; i += 1) { const u = rgb[i * 3]!, v = rgb[i * 3 + 1]!, z = rgb[i * 3 + 2]!, a = share[i]!; r += u; g += v; b += z; rr += u * u; rg += u * v; rb += u * z; gg += v * v; gb += v * z; bb += z * z; s += a; sr += a * u; sg += a * v; sb += a * z; }
    r /= 9; g /= 9; b /= 9; s /= 9;
    const a00 = rr / 9 - r * r + e, a01 = rg / 9 - r * g, a02 = rb / 9 - r * b, a11 = gg / 9 - g * g + e, a12 = gb / 9 - g * b, a22 = bb / 9 - b * b + e, y0 = sr / 9 - s * r, y1 = sg / 9 - s * g, y2 = sb / 9 - s * b;
    const c00 = a11 * a22 - a12 * a12, c01 = a02 * a12 - a01 * a22, c02 = a01 * a12 - a02 * a11, o = 1 / (a00 * c00 + a01 * c01 + a02 * c02);
    const p = (c00 * y0 + c01 * y1 + c02 * y2) * o, q = (c01 * y0 + (a00 * a22 - a02 * a02) * y1 + (a01 * a02 - a00 * a12) * y2) * o, t = (c02 * y0 + (a01 * a02 - a00 * a12) * y1 + (a00 * a11 - a01 * a01) * y2) * o;
    raw[k * 4] = p; raw[k * 4 + 1] = q; raw[k * 4 + 2] = t; raw[k * 4 + 3] = s - p * r - q * g - t * b; has[k] = 1;
  }
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const k = y * w + x; if (zone[k] !== OPEN) continue;
    let p = 0, q = 0, t = 0, base = 0, count = 0;
    for (let row = k - w; row <= k + w; row += w) for (let i = row - 1; i <= row + 1; i += 1) if (has[i]) { p += raw[i * 4]!; q += raw[i * 4 + 1]!; t += raw[i * 4 + 2]!; base += raw[i * 4 + 3]!; count += 1; }
    if (count) { out[k * 4] = p / count; out[k * 4 + 1] = q / count; out[k * 4 + 2] = t / count; out[k * 4 + 3] = base / count; }
  }
  return out;
}

/** The share that the lines round `x`, `y` give a color. */
function readLine(lines: Float32Array, w: number, h: number, x: number, y: number, r: number, g: number, b: number): number {
  const gx = Math.max(0, Math.min(w - 1.001, x)), gy = Math.max(0, Math.min(h - 1.001, y)), x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0, p = (y0 * w + x0) * 4, q = p + w * 4;
  const s0 = (1 - fx) * (1 - fy), s1 = fx * (1 - fy), s2 = (1 - fx) * fy, s3 = fx * fy;
  return clamp((lines[p]! * s0 + lines[p + 4]! * s1 + lines[q]! * s2 + lines[q + 4]! * s3) * r + (lines[p + 1]! * s0 + lines[p + 5]! * s1 + lines[q + 1]! * s2 + lines[q + 5]! * s3) * g
    + (lines[p + 2]! * s0 + lines[p + 6]! * s1 + lines[q + 2]! * s2 + lines[q + 6]! * s3) * b + lines[p + 3]! * s0 + lines[p + 7]! * s1 + lines[q + 3]! * s2 + lines[q + 7]! * s3);
}

/** The strands' own color, in linear light, and how far it is taken: by pixel, where a stretch of strands is. */
export interface StrandColors { readonly at: Int32Array; readonly rgb: Float32Array; readonly much: Float32Array }

/** One row of both colors, each pixel's evened with those of the four beside it and held to what the photo shows there. */
function bothOfRow(now: Float32Array, im: Float32Array, al: Float32Array, nw: number, nh: number, y: number): void {
  for (let x = 0, i = y * nw; x < nw; x += 1, i += 1) {
    const a = al[i]!, b = 1 - a, q = i * 6;
    let sum = 0, fr = 0, fg = 0, fb = 0, br = 0, bg = 0, bb = 0;
    if (x > 0) { const k = SOLVE.smooth + SOLVE.edge * Math.abs(a - al[i - 1]!), p = q - 6; sum += k; fr += k * now[p]!; fg += k * now[p + 1]!; fb += k * now[p + 2]!; br += k * now[p + 3]!; bg += k * now[p + 4]!; bb += k * now[p + 5]!; }
    if (x < nw - 1) { const k = SOLVE.smooth + SOLVE.edge * Math.abs(a - al[i + 1]!), p = q + 6; sum += k; fr += k * now[p]!; fg += k * now[p + 1]!; fb += k * now[p + 2]!; br += k * now[p + 3]!; bg += k * now[p + 4]!; bb += k * now[p + 5]!; }
    if (y > 0) { const k = SOLVE.smooth + SOLVE.edge * Math.abs(a - al[i - nw]!), p = q - nw * 6; sum += k; fr += k * now[p]!; fg += k * now[p + 1]!; fb += k * now[p + 2]!; br += k * now[p + 3]!; bg += k * now[p + 4]!; bb += k * now[p + 5]!; }
    if (y < nh - 1) { const k = SOLVE.smooth + SOLVE.edge * Math.abs(a - al[i + nw]!), p = q + nw * 6; sum += k; fr += k * now[p]!; fg += k * now[p + 1]!; fb += k * now[p + 2]!; br += k * now[p + 3]!; bg += k * now[p + 4]!; bb += k * now[p + 5]!; }
    if (sum === 0) continue;
    const a00 = a * a + sum, a01 = a * b, a11 = b * b + sum, o = 1 / (a00 * a11 - a01 * a01);
    const ur = a * im[i * 3]! + fr, ug = a * im[i * 3 + 1]! + fg, ub = a * im[i * 3 + 2]! + fb, zr = b * im[i * 3]! + br, zg = b * im[i * 3 + 1]! + bg, zb = b * im[i * 3 + 2]! + bb;
    now[q] = clamp((a11 * ur - a01 * zr) * o); now[q + 1] = clamp((a11 * ug - a01 * zg) * o); now[q + 2] = clamp((a11 * ub - a01 * zb) * o);
    now[q + 3] = clamp((a00 * zr - a01 * ur) * o); now[q + 4] = clamp((a00 * zg - a01 * ug) * o); now[q + 5] = clamp((a00 * zb - a01 * ub) * o);
  }
}

/**
 * What the strands of a cut-out look like without the old ground: both colors of every pixel, the thing's and the ground's,
 * as smooth as the photo lets them be, from coarse to fine (after Germer, Uelwer, Conrad and Harmeling, "Fast Multi-Level
 * Foreground Estimation", 2020). Null where there are no strands that can be told.
 */
export function strandColors(kept: Uint8Array, photo: Photo): StrandColors | null {
  const part = partOf(kept, photo), rim = part && (findRim(part, photo, 'mask') ?? findRim(part, photo, 'photo'));
  if (!rim) return null;
  const { by, data, h, left, much, top, w } = rim, { width } = photo, small = rim.kept, both = new Float32Array(w * h * 6), done = new Uint8Array(w * h);
  const near = summed(much, 1, rim.gw, rim.gh, 1), soft = (i: number) => small[i]! > 0 && small[i]! < 255 && near[Math.floor(Math.floor(i / w) / rim.cell) * rim.gw + Math.floor(i % w / rim.cell)]! > 1e-6;
  for (const part of squares(w, h, 768, 64, soft)) {
    let fw = 1, fh = 1, before = new Float32Array(6).fill(0.5);
    const levels = Math.max(1, Math.ceil(Math.log2(Math.max(part.w, part.h))));
    for (let level = 0; level <= levels; level += 1) {
      const nw = Math.max(1, Math.round(part.w ** (level / levels))), nh = Math.max(1, Math.round(part.h ** (level / levels))), now = new Float32Array(nw * nh * 6), im = new Float32Array(nw * nh * 3), al = new Float32Array(nw * nh);
      for (let y = 0, i = 0; y < nh; y += 1) for (let x = 0; x < nw; x += 1, i += 1) {
        const s = (Math.min(part.h - 1, Math.floor((y + 0.5) * part.h / nh)) + part.top) * w + Math.min(part.w - 1, Math.floor((x + 0.5) * part.w / nw)) + part.left, from = (Math.min(fh - 1, Math.floor(y * fh / nh)) * fw + Math.min(fw - 1, Math.floor(x * fw / nw))) * 6;
        im[i * 3] = LINEAR[data[s * 4]!]!; im[i * 3 + 1] = LINEAR[data[s * 4 + 1]!]!; im[i * 3 + 2] = LINEAR[data[s * 4 + 2]!]!; al[i] = small[s]! / 255;
        for (let c = 0; c < 6; c += 1) now[i * 6 + c] = before[from + c]!;
      }
      for (let round = Math.max(nw, nh) <= 32 ? 10 : level === levels ? 3 : 2; round > 0; round -= 1) for (let y = 0; y < nh; y += 1) bothOfRow(now, im, al, nw, nh, y);
      before = now; fw = nw; fh = nh;
    }
    for (let y = part.y0; y <= part.y1; y += 1) for (let x = part.x0; x <= part.x1; x += 1) { const i = y * w + x, p = ((y - part.top) * part.w + x - part.left) * 6; done[i] = 1; for (let c = 0; c < 6; c += 1) both[i * 6 + c] = before[p + c]!; }
  }
  let most = 0;
  for (let c = 0; c < near.length; c += 1) if (near[c]! >= 1e-6) most += (rim.cell * by) ** 2;
  const at = new Int32Array(most), rgb = new Float32Array(most * 3), parts = new Float32Array(most);
  let count = 0;
  eachHairy(rim, (x, y) => {
    const i = (y + top) * width + x + left, k = (y / by | 0) * w + (x / by | 0), share = kept[i]!;
    if (share === 0 || !done[k]) return;
    const part = smoothly(rim, much, (x + 0.5) / by, (y + 0.5) / by);
    if (part === 0) return;
    const p = i * 4, q = k * 6, to = count * 3, or = LINEAR[photo.data[p]!]!, og = LINEAR[photo.data[p + 1]!]!, ob = LINEAR[photo.data[p + 2]!]!;
    at[count] = i; parts[count] = part; count += 1;
    if (share === 255) { rgb[to] = or; rgb[to + 1] = og; rgb[to + 2] = ob; return; }
    const fr = both[q]!, fg = both[q + 1]!, fb = both[q + 2]!, br = both[q + 3]!, bg = both[q + 4]!, bb = both[q + 5]!, dr = fr - br, dg = fg - bg, db = fb - bb, length = dr * dr + dg * dg + db * db;
    // A pixel that is more the thing's than its share says was cleaned before, for an earlier background: it stays.
    const seen = length > 0.0025 ? clamp(((or - br) * dr + (og - bg) * dg + (ob - bb) * db) / length) : share / 255, a = Math.max(share / 255, seen), e = SOLVE.own;
    const own = (v: number, f: number, b: number) => clamp((a * (v - (1 - a) * b) + e * f) / (a * a + e));
    rgb[to] = own(or, fr, br); rgb[to + 1] = own(og, fg, bg); rgb[to + 2] = own(ob, fb, bb);
  });
  return count ? { at: at.slice(0, count), rgb: rgb.slice(0, count * 3), much: parts.slice(0, count) } : null;
}
