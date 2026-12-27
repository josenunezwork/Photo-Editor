/**
 * Carries the laid-in part of an image model's picture to the photo's full size. The model painted a small copy, every
 * pixel anew, so enlarged it is soft where nothing but a color changed. Where the edges of both pictures still agree, the
 * photo's own pixels are taken and only their color follows the reply; the reply's pixels stand only where something is new.
 */
import type { RgbaImage } from '@/lib/marketplace/types';
import type { PixelRect } from './layerProgramTypes';

export interface ReplyToCarry {
  /** The part of the small photo that was laid over, as it was. */
  readonly before: RgbaImage;
  /** The same part as the reply shows it, same size. */
  readonly after: RgbaImage;
}

/** Lengths are pixels of the small copy, halved until its long side is under `side`; levels are 0 to 255. */
const CARRY = Object.freeze({
  side: 1800,
  cell: 4,
  /** Reach, in cells, of one color rule. */
  reach: 1.6,
  /** Variance (three channels together) from which a place has edges that can tell something. */
  edges: 60,
  /** A rule leaves contrasts below this many levels as the photo has them. */
  quiet: 6,
  /**
   * Color comes from the reply itself, light only by rule: light would redraw a face. Levels of color finer than the reply's
   * pixels that a rule may add where it changes a color, since small dots lie past everything it was read from.
   */
  fineColor: 5,
  /** How much a place without edges asks its neighbors, near ones first. */
  spread: [1.2, 4, 12, 36],
  spreadFade: 0.08,
  /** Levels by which the colors may differ where a place without edges is the photo still. */
  sameColor: 5,
  /** Agreement below `gone` is new, above `kept` the photo's own. */
  gone: 0.45,
  kept: 0.65,
  /** What is new was painted small: this much of its finest detail is added before it is enlarged. */
  crisp: 0.6,
  /** Grain is taken from the plainest square of the photo with this side; below `leastGrain` levels the photo has none to speak of. */
  grainSide: 48,
  leastGrain: 0.5,
  mostGrain: 9,
});

type Field = Float32Array;

/** Three box passes along both axes, near a Gaussian of `sigma`; the border repeats. */
function smooth(field: Field, width: number, height: number, sigma: number): Field {
  if (sigma < 0.3) return field;
  const radius = Math.max(1, Math.round(Math.sqrt(sigma * sigma + 0.25) - 0.5 + 0.01));
  let from = field, to = new Float32Array(field.length);
  const spare = new Float32Array(field.length), span = 2 * radius + 1;
  const pass = (source: Field, target: Field, lines: number, length: number, line: number, step: number) => {
    for (let l = 0; l < lines; l += 1) {
      const start = l * line, last = start + (length - 1) * step;
      let sum = source[start]! * (radius + 1);
      for (let i = 1; i <= radius; i += 1) sum += source[Math.min(last, start + i * step)]!;
      for (let i = 0; i < length; i += 1) {
        target[start + i * step] = sum / span;
        sum += source[Math.min(last, start + (i + radius + 1) * step)]! - source[Math.max(start, start + (i - radius) * step)]!;
      }
    }
  };
  for (let round = 0; round < 3; round += 1) {
    pass(from, spare, height, width, width, 1);
    pass(spare, to, width, height, 1, width);
    if (round === 0) { from = to; to = new Float32Array(field.length); } else [from, to] = [to, from];
  }
  return from;
}

/** The three channels of a picture as means of `by` x `by` pixels, one after the other, softened a little so that grain is no edge. */
function smallPlanes({ width: w, height: h, data }: RgbaImage, by: number, width: number, height: number): readonly Field[] {
  const planes = [0, 1, 2].map(() => new Float32Array(width * height)), [r, g, b] = planes as [Field, Field, Field], count = new Float32Array(width * height);
  for (let y = 0, at = 0; y < h; y += 1) {
    const row = Math.floor(y / by) * width;
    for (let x = 0; x < w; x += 1, at += 4) { const i = row + Math.floor(x / by); r[i]! += data[at]!; g[i]! += data[at + 1]!; b[i]! += data[at + 2]!; count[i]! += 1; }
  }
  return planes.map(plane => { for (let i = 0; i < plane.length; i += 1) plane[i]! /= count[i]!; return smooth(plane, width, height, 1); });
}

/** Share of what varies in `own` that a linear reading of `other` explains; both as covariances of three channels. */
function explained(own: readonly number[], other: readonly number[], cross: readonly number[], ridge: number): number {
  const inverse = invert(other, ridge);
  let total = 0, left = 0;
  for (let c = 0; c < 3; c += 1) {
    const x = cross[c]!, y = cross[c + 3]!, z = cross[c + 6]!;
    total += own[SYMMETRIC[c]![c]!]!;
    left += x * (inverse[0]! * x + inverse[1]! * y + inverse[2]! * z) + y * (inverse[1]! * x + inverse[3]! * y + inverse[4]! * z) + z * (inverse[2]! * x + inverse[4]! * y + inverse[5]! * z);
  }
  return total <= 0 ? 1 : Math.max(0, Math.min(1, left / total));
}

/** Where the pair of channels lies in the six numbers of a symmetric 3 x 3 matrix. */
const SYMMETRIC = [[0, 1, 2], [1, 3, 4], [2, 4, 5]] as const;

function invert(m: readonly number[], ridge: number): readonly number[] {
  const a = m[0]! + ridge, b = m[1]!, c = m[2]!, d = m[3]! + ridge, e = m[4]!, f = m[5]! + ridge;
  const A = d * f - e * e, B = c * e - b * f, C = b * e - c * d, det = a * A + b * B + c * C;
  return [A / det, B / det, C / det, (a * f - c * c) / det, (b * c - a * e) / det, (a * d - b * b) / det];
}

export interface CarriedReply {
  /** The grid of the rules, and how many of its cells a pixel of the pair is wide. */
  readonly width: number;
  readonly height: number;
  readonly perPixel: number;
  /** Twelve numbers for each cell: for each channel, its share of the photo's three and what is added. */
  readonly rules: Float32Array;
  /** 0 to 1 for each cell: how surely its edges are the photo's own. */
  readonly agree: Float32Array;
  /** For each cell, by how many levels fine color may leave `tint`. */
  readonly room: Float32Array;
  /** Red and blue without the light, as the reply has them and as the rules give them, on a finer grid; green follows. */
  readonly tint: Readonly<{ width: number; height: number; perPixel: number; colors: Float32Array }>;
}

const SIX = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]] as const, NINE = [0, 1, 2].flatMap(a => [0, 1, 2].map(b => [a, b] as const));
const STATS = 27;

/** Reads the small pair once: a color rule for each place, and where the reply shows something new. */
export function readReply({ before, after }: ReplyToCarry): CarriedReply {
  const { cell } = CARRY, by = Math.max(1, Math.ceil(Math.max(before.width, before.height) / CARRY.side)), w = Math.ceil(before.width / by), h = Math.ceil(before.height / by);
  const width = Math.ceil(w / cell), height = Math.ceil(h / cell), cells = width * height, planes = [...smallPlanes(before, by, w, h), ...smallPlanes(after, by, w, h)];
  // Per cell: six means, the squares of the photo and of the reply, and the photo times the reply.
  const sums = Array.from({ length: STATS }, () => new Float32Array(cells)), pairs = [...SIX, ...SIX.map(([a, b]) => [a + 3, b + 3] as const), ...NINE.map(([a, b]) => [a, b + 3] as const)];
  const add = (into: Field, left: Field, right: Field | null) => {
    for (let y = 0, i = 0; y < h; y += 1) {
      const row = Math.floor(y / cell) * width;
      for (let x = 0; x < w; x += 1, i += 1) into[row + (x >> 2)]! += right ? left[i]! * right[i]! : left[i]!;
    }
    for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) into[i]! /= Math.min(cell, w - x * cell) * Math.min(cell, h - y * cell);
    return smooth(into, width, height, CARRY.reach);
  };
  const mean = planes.map((plane, k) => add(sums[k]!, plane, null)), product = pairs.map(([a, b], k) => add(sums[k + 6]!, planes[a]!, planes[b]!));

  const rules = new Float32Array(cells * 12), room = new Float32Array(cells), said = new Float32Array(cells), sure = new Float32Array(cells);
  for (let i = 0; i < cells; i += 1) {
    const m = mean.map(f => f[i]!), spread = pairs.map(([a, b], k) => product[k]![i]! - m[a]! * m[b]!);
    const oo = spread.slice(0, 6), nn = spread.slice(6, 12), on = spread.slice(12), no = NINE.map(([a, b]) => on[b * 3 + a]!);
    // Where the photo is plain its own grain stays, as strong as the light there.
    const light = Math.max(0.3, Math.min(1.5, (m[3]! + 2 * m[4]! + m[5]! + 32) / (m[0]! + 2 * m[1]! + m[2]! + 32))), inverse = invert(oo, CARRY.quiet ** 2);
    let turned = 0;
    for (let c = 0; c < 3; c += 1) {
      const gap = [0, 1, 2].map(a => on[a * 3 + c]! - light * oo[SYMMETRIC[a]![c]!]!);
      let added = m[c + 3]!;
      for (let a = 0; a < 3; a += 1) {
        const share = (a === c ? light : 0) + gap.reduce((sum, value, b) => sum + inverse[SYMMETRIC[a]![b]!]! * value, 0);
        rules[i * 12 + c * 4 + a] = share;
        turned += (share - (a === c ? light : 0)) ** 2;
        added -= share * m[a]!;
      }
      rules[i * 12 + c * 4 + 3] = added;
    }
    room[i] = CARRY.fineColor / Math.max(0.03, Math.min(1, Math.sqrt(turned)));
    const edges = Math.max(oo[0]! + oo[3]! + oo[5]!, nn[0]! + nn[3]! + nn[5]!), seen = edges * edges / (edges * edges + CARRY.edges ** 2);
    const agrees = Math.min(explained(nn, oo, on, 4), explained(oo, nn, no, 4));
    const apart = Math.max(Math.abs(m[0]! - m[3]!), Math.abs(m[1]! - m[4]!), Math.abs(m[2]! - m[5]!)), same = Math.max(0, 1 - apart / CARRY.sameColor) * (1 - seen) * 0.5;
    sure[i] = seen + same + 1e-6;
    said[i] = seen * agrees + same + 0.5e-6;
  }
  const agree = new Float32Array(cells), weight = new Float32Array(cells);
  CARRY.spread.forEach((sigma, step) => {
    const fade = CARRY.spreadFade ** step, a = smooth(said, width, height, sigma), b = smooth(sure, width, height, sigma);
    for (let i = 0; i < cells; i += 1) { agree[i]! += fade * a[i]!; weight[i]! += fade * b[i]!; }
  });
  for (let i = 0; i < cells; i += 1) agree[i]! /= weight[i]!;

  const colors = new Float32Array(w * h * 4), row = new Float32Array(width * 12);
  for (let y = 0, i = 0; y < h; y += 1) {
    readRow(rules, 12, width, height, (y + 0.5) / cell - 0.5, row);
    for (let x = 0; x < w; x += 1, i += 1) {
      const fx = Math.max(0, Math.min(width - 1, (x + 0.5) / cell - 0.5)), x0 = Math.floor(fx), t = fx - x0, a = x0 * 12, b = Math.min(width - 1, x0 + 1) * 12;
      const ruled = (c: number) => {
        let sum = 0;
        for (let k = 0; k < 4; k += 1) sum += (row[a + c * 4 + k]! * (1 - t) + row[b + c * 4 + k]! * t) * (k < 3 ? planes[k]![i]! : 1);
        return sum;
      };
      const r = planes[3]![i]!, b3 = planes[5]![i]!, light = luma(r, planes[4]![i]!, b3), r2 = ruled(0), b2 = ruled(2), light2 = luma(r2, ruled(1), b2);
      colors.set([r - light, b3 - light, r2 - light2, b2 - light2], i * 4);
    }
  }
  return { width, height, perPixel: 1 / (cell * by), rules, agree, room, tint: { width: w, height: h, perPixel: 1 / by, colors } };
}

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/** One line of a grid with `per` numbers in each cell, between its rows. */
function readRow(field: Field, per: number, width: number, height: number, at: number, into: Field): void {
  const y = Math.max(0, Math.min(height - 1, at)), y0 = Math.floor(y), t = y - y0, upper = y0 * width * per, lower = Math.min(height - 1, y0 + 1) * width * per;
  for (let i = 0; i < width * per; i += 1) into[i] = field[upper + i]! * (1 - t) + field[lower + i]! * t;
}

/** The reply with its finest detail raised, never past its neighbors, so no edge gets a rim. */
export function crispReply({ width, height, data }: RgbaImage): RgbaImage {
  const out = new Uint8Array(data);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1, at = (y * width + 1) * 4; x < width - 1; x += 1, at += 4) for (let c = at; c < at + 3; c += 1) {
    const here = data[c]!, a = data[c - 4]!, b = data[c + 4]!, up = data[c - width * 4]!, down = data[c + width * 4]!;
    const raised = here + CARRY.crisp * (here - (a + b + up + down) / 4);
    out[c] = Math.max(Math.min(here, a, b, up, down), Math.min(Math.max(here, a, b, up, down), Math.round(raised)));
  }
  return { width, height, data: out };
}

/** The photo's own grain: what is left of its plainest square without its shading. Null where it has none, or only burnt-out squares are plain. */
export function grainOf({ width, height, data }: RgbaImage): Float32Array | null {
  const side = CARRY.grainSide, hop = Math.max(side, Math.floor(Math.max(width, height) / 60)), level = (x: number, y: number) => { const at = (y * width + x) * 4; return luma(data[at]!, data[at + 1]!, data[at + 2]!); };
  const read = (left: number, top: number, step: number) => {
    const grain = new Float32Array(side * side);
    let sum = 0, rough = 0;
    for (let y = 0; y < side; y += step) for (let x = 0; x < side; x += step) {
      const px = left + x, py = top + y;
      let around = 0;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) around += level(px + dx, py + dy);
      const here = level(px, py), left25 = here - around / 25;
      grain[y * side + x] = left25;
      sum += here;
      rough += left25 * left25;
    }
    const looked = Math.ceil(side / step) ** 2;
    return { grain, mean: sum / looked, rough: Math.sqrt(rough / looked) };
  };
  const squares: { left: number; top: number; rough: number }[] = [];
  for (let top = 2; top + side + 2 <= height; top += hop) for (let left = 2; left + side + 2 <= width; left += hop) {
    const { mean, rough } = read(left, top, 6);
    if (mean > 40 && mean < 225) squares.push({ left, top, rough });
  }
  if (squares.length < 4) return null;
  // The very plainest may be a surface without grain, so a square from the plainest tenth speaks for the photo.
  const { left, top } = squares.sort((a, b) => a.rough - b.rough)[Math.floor(squares.length * 0.1)]!, { grain, rough } = read(left, top, 1);
  return rough < CARRY.leastGrain || rough > CARRY.mostGrain ? null : grain;
}

/** That grain without end: every square of it is turned and moved by its own place, so none repeats. */
function grainAt(grain: Float32Array, x: number, y: number): number {
  const side = CARRY.grainSide, column = Math.floor(x / side), line = Math.floor(y / side), mix = Math.imul(column * 73856093 ^ line * 19349663, 0x5bd1e995) >>> 0;
  const dx = (x + (mix & 63)) % side, dy = (y + (mix >> 6 & 63)) % side, a = mix & 4096 ? side - 1 - dx : dx, b = mix & 8192 ? side - 1 - dy : dy;
  return grain[mix & 16384 ? a * side + b : b * side + a]!;
}

/**
 * Writes the carried part into `out`, a picture of the photo's full size that already holds the enlarged reply in `rect`:
 * wherever the reply agrees with the photo, `photo` takes its place in the reply's colors. `cover` is how much of the reply shows.
 */
export function carryReply(photo: RgbaImage, out: Uint8Array, rect: PixelRect, cover: Uint8Array | null, small: Readonly<{ width: number; height: number }>, read: CarriedReply, grain: Float32Array | null): void {
  const { width, height, perPixel, rules, agree, room, tint } = read, scaleX = small.width / rect.width, scaleY = small.height / rect.height;
  const row = new Float32Array(width * 12), surely = new Float32Array(width), rooms = new Float32Array(width), colors = new Float32Array(tint.width * 4);
  for (let y = 0; y < rect.height; y += 1) {
    const at = (y + 0.5) * scaleY;
    readRow(rules, 12, width, height, at * perPixel - 0.5, row);
    readRow(agree, 1, width, height, at * perPixel - 0.5, surely);
    readRow(room, 1, width, height, at * perPixel - 0.5, rooms);
    readRow(tint.colors, 4, tint.width, tint.height, at * tint.perPixel - 0.5, colors);
    for (let x = 0; x < rect.width; x += 1) {
      const shown = cover ? cover[y * rect.width + x]! / 255 : 1;
      if (shown === 0) continue;
      const across = (x + 0.5) * scaleX, fx = Math.max(0, Math.min(width - 1, across * perPixel - 0.5)), x0 = Math.floor(fx), t = fx - x0, u = 1 - t, x1 = Math.min(width - 1, x0 + 1);
      const s = Math.max(0, Math.min(1, (surely[x0]! * u + surely[x1]! * t - CARRY.gone) / (CARRY.kept - CARRY.gone))), share = s * s * (3 - 2 * s);
      const to = ((rect.y + y) * photo.width + rect.x + x) * 4;
      if (share < 1 && grain) {
        const more = grainAt(grain, rect.x + x, rect.y + y) * shown;
        for (let c = to; c < to + 3; c += 1) out[c] = Math.max(0, Math.min(255, Math.round(out[c]! + more)));
      }
      if (share === 0) continue;
      const r = photo.data[to]!, g = photo.data[to + 1]!, b = photo.data[to + 2]!, l = x0 * 12, m = x1 * 12;
      const red = (row[l]! * r + row[l + 1]! * g + row[l + 2]! * b + row[l + 3]!) * u + (row[m]! * r + row[m + 1]! * g + row[m + 2]! * b + row[m + 3]!) * t;
      const green = (row[l + 4]! * r + row[l + 5]! * g + row[l + 6]! * b + row[l + 7]!) * u + (row[m + 4]! * r + row[m + 5]! * g + row[m + 6]! * b + row[m + 7]!) * t;
      const blue = (row[l + 8]! * r + row[l + 9]! * g + row[l + 10]! * b + row[l + 11]!) * u + (row[m + 8]! * r + row[m + 9]! * g + row[m + 10]! * b + row[m + 11]!) * t;
      const light = luma(red, green, blue), most = rooms[x0]! * u + rooms[x1]! * t;
      const tx = Math.max(0, Math.min(tint.width - 1, across * tint.perPixel - 0.5)), t0 = Math.floor(tx), v = tx - t0, w = 1 - v, p = t0 * 4, q = Math.min(tint.width - 1, t0 + 1) * 4;
      const fine = (own: number, given: number) => Math.max(-most, Math.min(most, own - given));
      const cr = colors[p]! * w + colors[q]! * v + fine(red - light, colors[p + 2]! * w + colors[q + 2]! * v), cb = colors[p + 1]! * w + colors[q + 1]! * v + fine(blue - light, colors[p + 3]! * w + colors[q + 3]! * v);
      const write = (c: number, level: number, own: number) => {
        const carried = own + (Math.max(0, Math.min(255, level)) - own) * shown;
        out[to + c] = Math.round(out[to + c]! * (1 - share) + carried * share);
      };
      write(0, light + cr, r);
      write(1, light - (0.299 * cr + 0.114 * cb) / 0.587, g);
      write(2, light + cb, b);
    }
  }
}
