/**
 * Draws an edge through the hole: a narrow strip that takes its grain from the photo's own edge on either side of the
 * hole, mirrored along it, while its colours pass from those of the one end to those of the other.
 */
import { FILL_HOLE, FILL_KNOWN } from './fillRoles';
import type { Point } from './edgeRays';

/** One end of an edge: where it comes to the hole, the way it goes in, and how far out it is seen, in pixels. */
export interface End { readonly p: Point; readonly d: Point; readonly reach: number }

export interface Picture { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray; readonly state: Uint8Array }

/** Pixels along the edge over which its colours are averaged. */
const CALM = 10;
/** Farther than this from what an edge usually looks like, something else is in the picture. */
const ELSE = 14;
/** Widest half of a strip. */
const WIDEST = 40;
/** Tangents this close to the straight way across are the same line, in degrees. */
const STRAIGHT = 2.5;

const middleOf = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;

/** What an edge looks like beside the hole, on lines `n` pixels to its side. */
class Tube {
  readonly rows: number;
  /** For every line, how far out the photo is taken from, and its colours averaged from there on outwards. */
  private readonly start: Float32Array;
  private readonly calm: Float32Array;
  readonly length: number;
  readonly nx: number;
  readonly ny: number;

  constructor(private readonly picture: Picture, readonly p: Point, readonly d: Point, reach: number, side: 1 | -1, readonly half: number, limit: number) {
    this.nx = -d.y * side; this.ny = d.x * side;
    const rows = this.rows = 2 * half + 1, far = Math.max(CALM + 2, Math.ceil(Math.min(limit, reach)));
    this.start = new Float32Array(rows).fill(NaN);
    const { width, height, data, state } = picture;
    const raw = new Float32Array(rows * far * 3).fill(NaN);
    for (let row = 0; row < rows; row += 1) {
      const n = row - half;
      const place = (u: number): number => {
        const x = Math.round(p.x - u * d.x + n * this.nx), y = Math.round(p.y - u * d.y + n * this.ny);
        return x < 1 || y < 1 || x >= width - 1 || y >= height - 1 ? -1 : y * width + x;
      };
      // Where the hole ends on this line: it is met at a slant, so each line has its own place.
      let first = -far;
      for (let u = far - 1; u >= -far; u -= 1) { const q = place(u); if (q >= 0 && state[q] !== FILL_KNOWN) { first = u + 2; break; } }
      if (first > far - CALM) continue;
      this.start[row] = first;
      for (let k = 0; k < far; k += 1) {
        const q = place(first + k);
        if (q >= 0 && state[q] === FILL_KNOWN) for (let c = 0; c < 3; c += 1) raw[(row * far + k) * 3 + c] = data[q * 4 + c]!;
      }
    }
    const [from, to] = this.steady(raw, far);
    this.length = to - from;
    this.calm = new Float32Array(rows * this.length * 3);
    for (let row = 0; row < rows; row += 1) {
      this.start[row] = this.start[row]! + from;
      const sum = new Float64Array(this.length * 3 + 3);
      for (let c = 0; c < 3; c += 1) for (let k = 0, last = 0; k < this.length; k += 1) {
        const value = raw[(row * far + from + k) * 3 + c]!;
        if (!Number.isNaN(value)) last = value;
        sum[k * 3 + 3 + c] = sum[k * 3 + c]! + last;
      }
      for (let k = 0; k < this.length; k += 1) {
        const a = Math.max(0, k - CALM), b = Math.min(this.length, k + CALM + 1);
        for (let c = 0; c < 3; c += 1) this.calm[(row * this.length + k) * 3 + c] = (sum[b * 3 + c]! - sum[a * 3 + c]!) / (b - a);
      }
    }
  }

  /** The longest stretch that shows this edge and nothing else: no rim of what stood in the hole, no cable across it. */
  private steady(raw: Float32Array, far: number): [number, number] {
    const usual = new Float32Array(this.rows * 3);
    for (let row = 0; row < this.rows; row += 1) for (let c = 0; c < 3; c += 1) {
      const seen: number[] = [];
      for (let k = 0; k < far; k += 4) { const value = raw[(row * far + k) * 3 + c]!; if (!Number.isNaN(value)) seen.push(value); }
      usual[row * 3 + c] = middleOf(seen);
    }
    const off = Array.from({ length: far }, (_, k) => {
      let sum = 0, count = 0, lines = 0;
      for (let row = 0; row < this.rows; row += 1) {
        if (Number.isNaN(this.start[row]!)) continue;
        lines += 1;
        const at = (row * far + k) * 3;
        if (Number.isNaN(raw[at]!)) continue;
        count += 1;
        sum += Math.abs(raw[at]! - usual[row * 3]!) + Math.abs(raw[at + 1]! - usual[row * 3 + 1]!) + Math.abs(raw[at + 2]! - usual[row * 3 + 2]!);
      }
      return count < 0.9 * lines ? Infinity : sum / Math.max(1, 3 * count);
    });
    const most = Math.max(ELSE, 3 * middleOf(off.slice()));
    let from = 0, to = 0;
    for (let k = 0, start = 0; k <= far; k += 1) {
      if (k < far && off[k]! <= most) continue;
      if (k - start > to - from) { from = start; to = k; }
      start = k + 1;
    }
    return to - from < CALM + 2 ? [0, far] : [from === 0 ? 0 : Math.min(from + 2, to - CALM), to];
  }

  /** The averaged colour on line `n`, `k` pixels out from where the photo begins; null where nothing is known. */
  private calmAt(n: number, k: number, c: number): number {
    const at = Math.max(0, Math.min(this.rows - 1, n + this.half)), row = Math.min(this.rows - 2, Math.floor(at)), f = at - row;
    return this.calm[(row * this.length + k) * 3 + c]! * (1 - f) + this.calm[((row + 1) * this.length + k) * 3 + c]! * f;
  }
  has(n: number): boolean {
    const row = Math.floor(n + this.half);
    return row >= 0 && row + 1 < this.rows && !Number.isNaN(this.start[row]!) && !Number.isNaN(this.start[row + 1]!);
  }
  edge(n: number, c: number): number { return this.calmAt(n, 0, c); }

  /** The grain, without the colours, of the photo mirrored into the hole: `t` pixels in from `p` on line `n`. */
  grain(n: number, t: number, out: Float64Array): void {
    const row = Math.round(n + this.half);
    const first = this.start[Math.max(0, Math.min(this.rows - 1, row))]!;
    const span = this.length - 3;
    // Out and back again, over and over.
    let k = Math.abs(first + t) % (2 * span);
    if (k > span) k = 2 * span - k;
    const u = first + k;
    let x = this.p.x - u * this.d.x + n * this.nx, y = this.p.y - u * this.d.y + n * this.ny;
    const { width, height, data } = this.picture;
    // Slid along the edge onto whole pixels one way, so that only the other way is interpolated and the grain stays sharp.
    const level = Math.abs(this.d.x) >= Math.abs(this.d.y);
    if (level) { const on = Math.round(x); y += ((on - x) * this.d.y) / this.d.x; x = on; } else { const on = Math.round(y); x += ((on - y) * this.d.x) / this.d.y; y = on; }
    const along = level ? y : x, base = Math.floor(along), f = along - base, stride = level ? width : 1;
    const q = level ? base * width + x : y * width + base;
    if (base < 1 || base + 2 >= (level ? height : width) || q < 0) { out.fill(0); return; }
    const w0 = ((-0.5 * f + 1) * f - 0.5) * f, w1 = (1.5 * f - 2.5) * f * f + 1, w2 = ((-1.5 * f + 2) * f + 0.5) * f, w3 = (0.5 * f - 0.5) * f * f;
    for (let c = 0; c < 3; c += 1) {
      out[c] = data[(q - stride) * 4 + c]! * w0 + data[q * 4 + c]! * w1 + data[(q + stride) * 4 + c]! * w2 + data[(q + 2 * stride) * 4 + c]! * w3
        - this.calmAt(n, Math.min(this.length - 1, Math.round(k)), c);
    }
  }
}

/** How steeply the averaged colours change from line to line. */
function slopes(tube: Tube): Float32Array {
  const out = new Float32Array(tube.rows * 3);
  for (let row = 1; row + 1 < tube.rows; row += 1) {
    const n = row - tube.half;
    if (!tube.has(n - 1) || !tube.has(n + 1)) continue;
    for (let c = 0; c < 3; c += 1) out[row * 3 + c] = (tube.edge(n + 1, c) - tube.edge(n - 1, c)) / 2;
  }
  return out;
}

/** How many pixels the second end lies to the side of the first, so that the same line of the edge meets itself. */
function sideways(a: Float32Array, b: Float32Array, rows: number, most: number): number {
  let best = 0, top = -Infinity;
  const at = (list: Float32Array, row: number, c: number): number => {
    const low = Math.floor(row), f = row - low;
    return low < 0 || low + 1 >= rows ? 0 : list[low * 3 + c]! * (1 - f) + list[(low + 1) * 3 + c]! * f;
  };
  for (let shift = -most; shift <= most; shift += 0.25) {
    let match = 0;
    for (let row = 0; row < rows; row += 1) for (let c = 0; c < 3; c += 1) match += a[row * 3 + c]! * at(b, row + shift, c);
    match *= 1 - 0.1 * Math.abs(shift) / most;
    if (match > top) { top = match; best = shift; }
  }
  return best;
}

/** The least half width of a strip whose ends were read from cells of this size, and how far to its sides it looks. */
const narrowest = (cell: number): number => Math.ceil(1.5 * cell) + 1;
const breadth = (cell: number): number => Math.max(narrowest(cell) + 2, Math.min(WIDEST, 7 * cell + 6)) + 2 * cell;

/** Half the width that takes in the whole of a soft edge, and the other edge of a joint or a cable along with it. */
function widthOf(steep: (row: number) => number, reach: number, cell: number): number {
  const least = narrowest(cell), most = reach - 2 * cell;
  let peak = 0, half = least;
  for (let n = -least; n <= least; n += 1) peak = Math.max(peak, steep(reach + n));
  const at = (n: number): number => Math.max(steep(reach - n), steep(reach + n));
  for (let n = least; n < most; n += 1) if (at(n) > 0.5 * peak) half = n + 1;
  while (half < most && at(half) > 0.15 * peak) half += 1;
  return half;
}
const steepness = (list: Float32Array, row: number): number => Math.hypot(list[row * 3]!, list[row * 3 + 1]!, list[row * 3 + 2]!);

/** Gets every pixel of the hole a strip covers: how far to the side of its line, and the colour (kept only for the call). */
export type Visit = (q: number, n: number, color: Float64Array) => void;

/** Calls back for the hole's pixels beside the way from `a` to `b`: how far along it, and how far to its side. */
function beside(picture: Picture, a: Point, b: Point, half: number, spare: number, visit: (q: number, t: number, n: number) => void): void {
  const { width, height, state } = picture;
  const size = Math.hypot(b.x - a.x, b.y - a.y) || 1, tx = (b.x - a.x) / size, ty = (b.y - a.y) / size;
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - half - spare)), x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x) + half + spare));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - half - spare)), y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y) + half + spare));
  for (let y = y0; y <= y1; y += 1) {
    let from = x0, to = x1;
    // Only what lies near the line in this row is looked at.
    if (Math.abs(ty) > 0.02) {
      const middle = a.x + ((y - a.y) * tx) / ty, off = half / Math.abs(ty) + 1;
      from = Math.max(x0, Math.floor(middle - off)); to = Math.min(x1, Math.ceil(middle + off));
    }
    for (let x = from; x <= to; x += 1) {
      const q = y * width + x;
      if (state[q] !== FILL_HOLE) continue;
      const t = (x - a.x) * tx + (y - a.y) * ty, n = (y - a.y) * tx - (x - a.x) * ty;
      if (Math.abs(n) <= half && t >= -spare && t < size + spare) visit(q, t, n);
    }
  }
}

/** A line through the hole and what is drawn along it. */
export interface Strip {
  draw(visit: Visit): void;
  /** The place on the line at this share of the way, and how long that way is. */
  at(share: number): Point;
  readonly length: number;
}

const angle = (one: Point, other: Point): number => Math.abs((Math.atan2(one.x * other.y - one.y * other.x, one.x * other.x + one.y * other.y) * 180) / Math.PI);

/**
 * The strip that carries an edge from one end to the other, straight or gently bent. `cell` is the size of what the ends
 * were read from: they may be off by that much to the side. The strip is at least as wide to each side as `least`.
 */
export function stripBetween(picture: Picture, from: End, to: End, cell: number, least = 0): Strip {
  const reach = Math.max(breadth(cell), least + 2 * cell), span = Math.hypot(to.p.x - from.p.x, to.p.y - from.p.y);
  const first = new Tube(picture, from.p, from.d, from.reach, 1, reach, Math.max(64, span));
  let last = new Tube(picture, to.p, to.d, to.reach, -1, reach, Math.max(64, span));
  const a = slopes(first), b = slopes(last);
  const shift = sideways(a, b, first.rows, narrowest(cell));
  const home = { x: to.p.x + shift * last.nx, y: to.p.y + shift * last.ny };
  if (shift !== 0) last = new Tube(picture, home, to.d, to.reach, -1, reach, Math.max(64, span));
  const half = Math.max(least, widthOf((row) => steepness(a, row) + steepness(b, Math.max(0, Math.min(first.rows - 1, Math.round(row + shift)))), reach, cell));

  const v = { x: home.x - from.p.x, y: home.y - from.p.y }, length = Math.hypot(v.x, v.y);
  const straight = angle(from.d, v) < STRAIGHT && angle(v, { x: -to.d.x, y: -to.d.y }) < STRAIGHT;
  const pieces = Math.max(1, Math.ceil(length / (straight ? 64 : 12)));
  const at = (s: number): Point => {
    if (straight) return { x: from.p.x + s * v.x, y: from.p.y + s * v.y };
    const h1 = (2 * s - 3) * s * s + 1, h2 = ((s - 2) * s + 1) * s * length, h3 = (3 - 2 * s) * s * s, h4 = (s - 1) * s * s * length;
    return { x: h1 * from.p.x + h2 * from.d.x + h3 * home.x - h4 * to.d.x, y: h1 * from.p.y + h2 * from.d.y + h3 * home.y - h4 * to.d.y };
  };
  return {
    at,
    length,
    draw(visit) {
      const grain = new Float64Array(3), color = new Float64Array(3);
      for (let k = 0; k < pieces; k += 1) {
        const p = at(k / pieces), e = at((k + 1) / pieces), size = Math.hypot(e.x - p.x, e.y - p.y) || 1;
        // A bent edge opens gaps between its pieces on the outer side: they reach a little into each other instead.
        beside(picture, p, e, half, straight ? 0 : half * 0.1 + 1, (q, t, n) => {
          const share = (k + Math.max(0, Math.min(1, t / size))) / pieces;
          const near = first.has(n), far = last.has(n);
          if (!near && !far) return;
          const use = near && (share < 0.5 || !far) ? first : last;
          use.grain(n, (use === first ? share : 1 - share) * length, grain);
          for (let c = 0; c < 3; c += 1) {
            const one = near ? first.edge(n, c) : last.edge(n, c), other = far ? last.edge(n, c) : one;
            color[c] = one * (1 - share) + other * share + grain[c]!;
          }
          visit(q, n, color);
        });
      }
    },
  };
}

/** The strip that carries an edge on to `by`: where it turns a corner and goes on to `to`, or where another line stops it. */
export function stripTo(picture: Picture, from: End, by: Point, to: End | null, cell: number): Strip {
  const reach = breadth(cell);
  const legs = [from, ...(to ? [to] : [])].map((end, n) => {
    const length = Math.hypot(by.x - end.p.x, by.y - end.p.y), d = { x: (by.x - end.p.x) / length, y: (by.y - end.p.y) / length };
    const tube = new Tube(picture, end.p, d, end.reach, n === 0 ? 1 : -1, reach, Math.max(64, length)), steep = slopes(tube);
    return { p: end.p, d, length, tube, half: widthOf((row) => steepness(steep, row), reach, cell) };
  });
  const half = Math.max(...legs.map((leg) => leg.half)), length = legs.reduce((sum, leg) => sum + leg.length, 0), [one, two] = legs;
  return {
    length,
    at(share) {
      const way = share * length, leg = way <= one!.length ? one! : two!, left = way <= one!.length ? way : length - way;
      return { x: leg.p.x + left * leg.d.x, y: leg.p.y + left * leg.d.y };
    },
    draw(visit) {
      const color = new Float64Array(3);
      legs.forEach((leg, index) => {
        const other = index === 0 ? two : one, side = index === 0 ? 1 : -1;
        const { width } = picture, more = other ? 2 * half : 0;
        const end = { x: leg.p.x + (leg.length + more) * leg.d.x, y: leg.p.y + (leg.length + more) * leg.d.y };
        beside(picture, leg.p, end, half, 0, (q, t, n) => {
          // Round a corner each pixel belongs to the leg on its own side of the line that halves it.
          if (other && t - leg.length > ((q % width) - other.p.x) * other.d.x + (Math.floor(q / width) - other.p.y) * other.d.y - other.length) return;
          if (!leg.tube.has(n * side)) return;
          leg.tube.grain(n * side, t, color);
          for (let c = 0; c < 3; c += 1) color[c] = color[c]! + leg.tube.edge(n * side, c);
          visit(q, n * side, color);
        });
      });
    },
  };
}
