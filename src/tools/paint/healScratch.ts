import type { SpotHealImage } from './spotHeal';

/**
 * Finds the scratch, crease or hair a healing stroke was drawn along. The ring is several times wider than such a
 * line, and beside it lies what the repair must leave alone: a pattern, a railing, the side of a nose.
 *
 * The pixels under the stroke are laid out straight, one row per pixel of the way. There the flaw is a ridge that
 * runs from end to end: lighter than both its sides, or darker than both, whatever lies beside it. Its color, width
 * and strength may change on the way. Dots, letters and edges that cross the stroke are ridges for a few rows only.
 */

export interface Point { readonly x: number; readonly y: number }

/** How strongly each pixel of a rectangle belongs to the scratch, 0 to 1. */
export interface ScratchCover {
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly cover: Float32Array;
}

/** How far to each side of a line its surroundings are looked at, as shares of the ring's radius. */
const SIDES = [0.12, 0.2, 0.32, 0.48];
/** What the straightened rows show beyond the ring at least, to compare what lies inside it with. */
const BEYOND = 10;
/** A line this many levels off both its sides stands out fully; less counts in proportion. */
const CLEAR = 22;
/** Share of the way on which the line must stand out, and how much more than the next best line under the stroke. */
const SURE = 0.8;
const OVER_NEXT = 1.35;
/** A fainter line counts where nothing else under the stroke comes near it: a pattern has many lines, a sky has none. */
const FAINT = 0.25;
const FAINT_OVER_NEXT = 4;
/** A wider look at the line must show it this much more clearly to be preferred. */
const NARROW = 1.08;
/** A stroke shorter than this many ring radii says nothing about a line. */
const LEAST_LENGTH = 1.5;
/** What is filled beyond the line on each side: its soft edge. */
const SOFT_EDGE = 2;
/** A blot on the line may be this much wider than the line on each side. */
const WIDER = 3;
/** The repair never goes further from the way than this many ring radii: what lies there was not asked for. */
const FURTHEST = 1.25;
/** Levels by which something beside the line may differ from what lies outside the ring. Scratches reach 4, rails and spoons 22. */
const MORE = 10;
/**
 * A thing that the line is part of ends at an edge: this share of its tone goes within this share of the ring's radius.
 * The shade beside a fold is as deep, but it fades: at most half of it goes there.
 */
const AT_ONCE = 0.6;
const EDGE_REACH = 0.16;
/** Ground whose levels lie further apart than this is not calm, and more of it standing out than this is a pattern or an edge. */
const CALM = 5;
const MOST_SPECKS = 0.08;
/** Rows filled past each end of the line. */
const ENDS = 6;
/** A faint end of the line still stands out by this share of what sets the whole of it apart from the next best line. */
const FAINTLY = 0.35;
/** Levels by which the line's own tone, or the shadow beside it, must differ from the surroundings all along the way. */
const LEAST_TONE = 3;
/** The same as a share of the line's tone. */
const TONE_SHARE = 0.12;
/** What keeps this share of the line's own tone is the line; the rest is what shades it. */
const BARE = 0.3;

/** Sorted as plain numbers, which on a long stroke takes a third of the time a comparing function does. */
const middleOf = (values: readonly number[]): number => new Float32Array(values).sort()[values.length >> 1] ?? 0;

/** One point for each pixel of the way, evened out over `reach` so that a shaky hand does not swing the rows. */
function evenWay(points: readonly Point[], reach: number): Point[] {
  const way: Point[] = [];
  points.forEach((to, index) => {
    const from = points[index - 1];
    if (!from) return;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)));
    for (let k = 0; k < steps; k += 1) way.push({ x: from.x + (to.x - from.x) * k / steps, y: from.y + (to.y - from.y) * k / steps });
  });
  const last = points[points.length - 1];
  if (last) way.push(last);
  const sumX = new Float64Array(way.length + 1);
  const sumY = new Float64Array(way.length + 1);
  way.forEach((point, index) => { sumX[index + 1] = sumX[index]! + point.x; sumY[index + 1] = sumY[index]! + point.y; });
  return way.map((_, index) => {
    const half = Math.min(reach, index, way.length - 1 - index);
    const from = index - half;
    const to = index + half + 1;
    return { x: (sumX[to]! - sumX[from]!) / (to - from), y: (sumY[to]! - sumY[from]!) / (to - from) };
  });
}

/**
 * The way of a stroke evened out over `reach`, and led on straight for `past` pixels at both ends: the ring reaches past
 * them, and so may what lies under it. Empty for a stroke shorter than `least`.
 */
export function wayUnder(points: readonly Point[], reach: number, past: number, least: number): Point[] {
  const drawn = evenWay(points, reach);
  if (!drawn.length || drawn.length < least) return [];
  const lead = (from: Point, to: Point): Point[] => {
    const length = Math.hypot(from.x - to.x, from.y - to.y) || 1;
    return Array.from({ length: past }, (_, k) => ({ x: from.x + (from.x - to.x) / length * (k + 1), y: from.y + (from.y - to.y) / length * (k + 1) }));
  };
  const steady = Math.min(reach, drawn.length - 1);
  return [...lead(drawn[0]!, drawn[steady]!).reverse(), ...drawn, ...lead(drawn[drawn.length - 1]!, drawn[drawn.length - 1 - steady]!)];
}

/** A line under a stroke, whatever it is a line of. */
export interface FoundLine {
  /**
   * The bare line, without what shades it: its middle for each pixel of the way, and whether it is still there or was
   * healed before; how far it reaches to each side; and how far it is filled past the two ends of the way, where it
   * goes on under the rim of the ring.
   */
  readonly middle: readonly (Point & { readonly there: boolean })[];
  readonly reach: number;
  readonly past: readonly number[];
  /** The line is the shine on a rail or the seam of a strap, and the stroke was meant for the whole of it. */
  readonly partOfMore: boolean;
  readonly cover: () => ScratchCover | null;
}

/** `points` lie on the image; `radius` is the ring's. Null when no line can be told from the picture with certainty. */
export function findLine(image: SpotHealImage, points: readonly Point[], radius: number): FoundLine | null {
  const { width, height, data } = image;
  const half = Math.ceil(radius);
  const looks = [...new Set(SIDES.map((share) => Math.max(3, Math.round(radius * share))))];
  // A line at the ring's rim is compared with what lies the widest look further out.
  const reach = half + Math.max(BEYOND, ...looks);
  const across = reach * 2 + 1;
  const way = wayUnder(points, half, half, Math.max(12, radius * LEAST_LENGTH));
  const rows = way.length;
  if (!rows) return null;

  /** The image point `side` pixels beside row `row`. */
  const placeAt = (row: number, side: number): Point => {
    const from = way[Math.max(0, row - half)]!;
    const to = way[Math.min(rows - 1, row + half)]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: way[row]!.x - (to.y - from.y) / length * side, y: way[row]!.y + (to.x - from.x) / length * side };
  };
  /** The straightened pixels, three rows averaged so that grain counts less. NaN off the image and where it is see-through. */
  const straight = new Float32Array(rows * across * 3).fill(NaN);
  for (let row = 0; row < rows; row += 1) for (let t = 0; t < across; t += 1) {
    const place = placeAt(row, t - reach);
    const x = Math.floor(place.x);
    const y = Math.floor(place.y);
    const offset = (y * width + x) * 4;
    if (x < 0 || y < 0 || x >= width || y >= height || data[offset + 3] !== 255) continue;
    for (let c = 0; c < 3; c += 1) straight[(row * across + t) * 3 + c] = data[offset + c]!;
  }
  const px = straight.slice();
  for (let k = across * 3; k < px.length - across * 3; k += 1) {
    const mean = (straight[k - across * 3]! + straight[k]! + straight[k + across * 3]!) / 3;
    if (!Number.isNaN(mean)) px[k] = mean;
  }

  interface Line { readonly score: number; readonly at: Int16Array; readonly side: number; readonly sign: 1 | -1; readonly clear: Float32Array }
  const strength = new Float32Array(rows * across);
  const total = new Float32Array(rows * across);
  const from = new Int8Array(rows * across);
  /** The line from end to end that stands out most, kept away from `other`. */
  const bestLine = (side: number, sign: 1 | -1, other: Line | null): Line => {
    for (let row = 0; row < rows; row += 1) for (let t = 0; t < across; t += 1) {
      const index = row * across + t;
      let out = 0;
      const inRing = Math.abs(t - reach) <= half;
      if (inRing && !(other && Math.abs(t - other.at[row]!) <= other.side + side)) for (let c = 0; c < 3; c += 1) {
        const own = px[index * 3 + c]!;
        const left = px[(index - side) * 3 + c]!;
        const right = px[(index + side) * 3 + c]!;
        // Past the edge of the photo there is one side only.
        const least = Math.min(Number.isNaN(left) ? Infinity : (own - left) * sign, Number.isNaN(right) ? Infinity : (own - right) * sign);
        if (least > out && least < Infinity) out = least;
      }
      strength[index] = Math.min(1, out / CLEAR);
      let most = row ? -Infinity : 0;
      if (row) for (let turn = -1; turn <= 1; turn += 1) {
        if (t + turn < 0 || t + turn >= across) continue;
        const sum = total[index - across + turn]! - Math.abs(turn) * 0.12;
        if (sum > most) { most = sum; from[index] = turn; }
      }
      total[index] = most + strength[index]!;
    }
    let end = 0;
    for (let t = 1; t < across; t += 1) if (total[(rows - 1) * across + t]! > total[(rows - 1) * across + end]!) end = t;
    const at = new Int16Array(rows);
    const clear = new Float32Array(rows);
    let seen = 0;
    let sum = 0;
    for (let row = rows - 1; row >= 0; row -= 1) {
      at[row] = end;
      const onPhoto = !Number.isNaN(px[(row * across + end) * 3]!);
      clear[row] = onPhoto ? strength[row * across + end]! : NaN;
      if (onPhoto && row >= half && row < rows - half) { seen += 1; sum += clear[row]!; }
      end += from[row * across + end]!;
    }
    return { score: seen ? sum / seen : 0, at, side, sign, clear };
  };
  // The narrowest look that shows the line says most about how wide it is.
  const lines = looks.flatMap((side) => [bestLine(side, 1, null), bestLine(side, -1, null)]);
  const sure = Math.max(...lines.map((line) => line.score)) >= SURE;
  const best = lines.reduce((found, line) => line.score > found.score * NARROW ? line : found);
  const next = bestLine(best.side, best.sign, best).score;
  if (best.score < FAINT || best.score < next * (sure ? OVER_NEXT : FAINT_OVER_NEXT)) return null;
  const { at, clear, side, sign } = best;

  /**
   * Whether the line is on a row, by how clearly it stands out on the `near` rows before and after. Past its end, and
   * where an earlier stroke healed it, no more stands out than beside it, where the next best line is. Rows beyond the
   * edge of the photo do not count: up to there it is as clear as anywhere.
   */
  const isThere = (row: number, share = 0.5, near = 4): boolean => {
    const some = clear.subarray(Math.max(0, row - near), row + near + 1).filter((value) => !Number.isNaN(value));
    return some.reduce((a, b) => a + b, 0) / some.length >= next + (best.score - next) * share;
  };
  let first = half;
  let last = rows - 1 - half;
  while (first < last && !isThere(first, FAINTLY)) first += 1;
  while (last > first && !isThere(last, FAINTLY)) last -= 1;
  /**
   * Under the rim of the ring the scratch may go on past the end of the stroke. It goes on as it came, with a slight
   * bend at most: what turns off there is the edge of a thing.
   */
  const follow = (end: number, out: 1 | -1): number => {
    const near = Math.min(half, last - first);
    const from = at[end]!;
    const slope = near ? (from - at[end - out * near]!) / near : 0;
    let on = 0;
    if (end === half || end === rows - 1 - half) {
      while (on < half && isThere(end + out * (on + 1)) && Math.abs(at[end + out * (on + 1)]! - from - slope * (on + 1)) < 3 + (on + 1) * 0.2) on += 1;
    }
    for (let past = on + 1; past <= on + ENDS; past += 1) at[end + out * past] = Math.round(from + slope * past);
    return end + out * on;
  };
  [first, last] = [follow(first, -1), follow(last, 1)];

  // How wide it is with the shadow beside it: what differs from the surroundings on most of the way. A pattern does not.
  const wide = side * 3 + 6;
  const own = (row: number, u: number, c: number): number => {
    const t = at[row]! + u;
    return t < 0 || t >= across ? NaN : px[(row * across + t) * 3 + c]!;
  };
  const besideOf = (row: number, c: number): { left: number; right: number } => {
    const mean = (to: number) => {
      let sum = 0;
      let count = 0;
      for (let k = 0; k < 4; k += 1) { const value = own(row, to * (wide - k), c); if (!Number.isNaN(value)) { sum += value; count += 1; } }
      return count ? sum / count : NaN;
    };
    const left = mean(-1);
    const right = mean(1);
    return { left: Number.isNaN(left) ? right : left, right: Number.isNaN(right) ? left : right };
  };
  const off = new Float32Array(wide * 2 + 1);
  const ownTone = new Float32Array(wide * 2 + 1);
  for (let c = 0; c < 3; c += 1) {
    const beside = Array.from({ length: rows }, (_, row) => besideOf(row, c));
    for (let u = -wide; u <= wide; u += 1) {
      const values: number[] = [];
      for (let row = first; row <= last; row += 1) {
        const { left, right } = beside[row]!;
        const value = own(row, u, c) - left - (right - left) * (u + wide) / (wide * 2);
        if (!Number.isNaN(value)) values.push(value);
      }
      const middle = middleOf(values);
      off[u + wide] = Math.max(off[u + wide]!, Math.abs(middle));
      ownTone[u + wide] = ownTone[u + wide]! + middle * sign;
    }
  }
  const outer = middleOf([...off.subarray(0, side), ...off.subarray(wide * 2 + 1 - side)]);
  const tone = Math.max(LEAST_TONE, outer * 2.5, Math.max(...off.subarray(wide - 1, wide + 2)) * TONE_SHARE);
  const edge = (step: 1 | -1): number => {
    let u = 0;
    while (Math.abs(u) < side * 2 && (off[u + step + wide]! > tone || off[u + step * 2 + wide]! > tone)) u += step;
    return u;
  };
  const left = edge(-1);
  const right = edge(1);
  const bareEdge = (step: 1 | -1): number => {
    let u = 0;
    while (Math.abs(u) < side * 2 && ownTone[u + step + wide]! > ownTone[wide]! * BARE) u += step;
    return u;
  };
  const bare = [bareEdge(-1), bareEdge(1)] as const;

  const spine: (Point & { readonly reach: number })[] = [];
  for (let row = Math.max(0, first - ENDS); row <= Math.min(rows - 1, last + ENDS); row += 1) {
    // Where the line is wider than elsewhere, a blot or a torn edge, it still has its own tone. Past its ends it has none.
    const widest = row < first || row > last ? 0 : WIDER;
    const widened = (from: number, step: 1 | -1): number => {
      let u = from;
      while (Math.abs(u - from) < widest) {
        let far = 0;
        let near = 0;
        for (let c = 0; c < 3; c += 1) {
          const ground = (own(row, from + step * (side + 3), c));
          far = Math.max(far, (own(row, 0, c) - ground) * sign);
          near = Math.max(near, (own(row, u + step, c) - ground) * sign);
        }
        if (!(far > CLEAR / 2 && near > far * 0.4)) break;
        u += step;
      }
      return u;
    };
    const from = widened(left, -1);
    const to = widened(right, 1);
    const low = Math.max(at[row]! - reach + from - SOFT_EDGE, -half * FURTHEST);
    const high = Math.min(at[row]! - reach + to + SOFT_EDGE, half * FURTHEST);
    spine.push({ ...placeAt(row, (low + high) / 2), reach: (high - low + 1) / 2 });
  }
  // A wide look tells the line from a bit of it that was left over, a narrow one where exactly it begins and ends.
  const there = Array.from({ length: rows }, (_, row) => isThere(row, 0.5, 25));
  for (let row = first; row <= last; row += 1) there[row] &&= (row > first && there[row - 1]!) || isThere(row);
  for (let row = last; row >= first; row -= 1) there[row] &&= (row < last && there[row + 1]!) || isThere(row);
  return {
    middle: Array.from({ length: last - first + 1 }, (_, k) => ({ ...placeAt(first + k, at[first + k]! - reach + (bare[0] + bare[1]) / 2), there: there[first + k]! })),
    reach: (bare[1] - bare[0]) / 2,
    past: [first === 0, last === rows - 1].map((goesOn) => goesOn ? Math.round(SOFT_EDGE + (bare[1] - bare[0]) / 2) : 0),
    partOfMore: isPartOfMore(),
    cover: () => coverOf([...spine, ...specksBeside(first, last)]),
  };

  function coverOf(places: readonly (Point & { readonly reach: number })[]): ScratchCover | null {
    const widest = Math.max(...places.map((p) => p.reach));
    const x0 = Math.max(0, Math.floor(Math.min(...places.map((p) => p.x)) - widest - 1));
    const y0 = Math.max(0, Math.floor(Math.min(...places.map((p) => p.y)) - widest - 1));
    const w = Math.min(width, Math.ceil(Math.max(...places.map((p) => p.x)) + widest + 1)) - x0;
    const h = Math.min(height, Math.ceil(Math.max(...places.map((p) => p.y)) + widest + 1)) - y0;
    if (w <= 0 || h <= 0) return null;
    const cover = new Float32Array(w * h);
    for (const p of places) {
      for (let y = Math.max(0, Math.floor(p.y - y0 - p.reach - 1)); y < Math.min(h, p.y - y0 + p.reach + 1); y += 1) {
        for (let x = Math.max(0, Math.floor(p.x - x0 - p.reach - 1)); x < Math.min(w, p.x - x0 + p.reach + 1); x += 1) {
          const strength = Math.min(1, p.reach + 0.5 - Math.hypot(x0 + x + 0.5 - p.x, y0 + y + 0.5 - p.y));
          if (strength > cover[y * w + x]!) cover[y * w + x] = strength;
        }
      }
    }
    return { rect: { x: x0, y: y0, w, h }, cover };
  }

  /**
   * Whether what lies beside the line differs from what lies outside the ring all along the way: then the line is the
   * shine on a rail or the seam of a strap, and the stroke was meant for the whole of it. A shade that fades out is a
   * fold's, and the fold is the line.
   */
  function isPartOfMore(): boolean {
    // Still off the surroundings' tone as far as a line may reach.
    if (Math.max(off[left - 1 + wide]!, off[right + 1 + wide]!) > Math.max(tone, MORE)) return true;
    const step = Math.max(4, Math.round(half * EDGE_REACH));
    const outside = half + BEYOND - 2;
    const sides = [[-half * 2 - step, left - SOFT_EDGE * 2 - 1], [right + SOFT_EDGE * 2 + 1, half * 2 + step]] as const;
    for (let c = 0; c < 3; c += 1) for (const [from, to] of sides) {
      /** The tone of each column beside the line: 0 outside the ring, so what reaches past the ring ends there at once. */
      const beside: number[] = [];
      for (let u = from; u <= to; u += 1) {
        const values: number[] = [];
        for (let row = first; row <= last; row += 1) {
          const t = at[row]! + u;
          if (Math.abs(t - reach) > half) continue;
          const a = px[(row * across + reach - outside) * 3 + c]!;
          const b = px[(row * across + reach + outside) * 3 + c]!;
          const value = px[(row * across + t) * 3 + c]!;
          // Between the two sides' tones, or beyond them by how much.
          const beyond = value > Math.max(a, b) ? value - Math.max(a, b) : value < Math.min(a, b) ? value - Math.min(a, b) : 0;
          if (!Number.isNaN(value) && !Number.isNaN(a + b)) values.push(beyond);
        }
        beside.push(values.length > (last - first) * 0.5 ? middleOf(values) : 0);
      }
      const most = Math.max(0, ...beside.map(Math.abs));
      if (most > MORE && beside.some((value, index) => Math.abs(value - (beside[index + step] ?? value)) > most * AT_ONCE)) return true;
    }
    return false;
  }

  /** Dust that the ring passed over beside the line. Only on calm ground: dots and freckles are many, dust is not. */
  function specksBeside(from: number, to: number): (Point & { reach: number })[] {
    const found: (Point & { reach: number })[] = [];
    // The windows overlap by half, so whatever is small lies whole in one of them.
    for (let start = from; start <= to; start += Math.ceil(half / 2)) {
      const end = Math.min(to, start + half - 1);
      const levels: number[][] = [[], [], []];
      const each = (visit: (index: number, row: number, t: number) => void) => {
        for (let row = start; row <= end; row += 1) for (let t = reach - half; t <= reach + half; t += 1) {
          const index = row * across + t;
          if (t >= at[row]! + left - SOFT_EDGE - WIDER && t <= at[row]! + right + SOFT_EDGE + WIDER) continue;
          if (!Number.isNaN(px[index * 3]!)) visit(index, row, t);
        }
      };
      each((index) => levels.forEach((level, c) => level.push(px[index * 3 + c]!)));
      if (levels[0]!.length < across) continue;
      const ground = levels.map(middleOf);
      const spread = Math.max(...levels.map((level, c) => middleOf(level.map((value) => Math.abs(value - ground[c]!)))));
      if (spread > CALM) continue;
      const odd = Math.max(16, spread * 6);
      const specks: (Point & { reach: number })[] = [];
      let runsOut = false;
      each((index, row, t) => {
        if (ground.every((level, c) => Math.abs(px[index * 3 + c]! - level) <= odd)) return;
        // Dust lies inside the ring; a letter or an edge goes on past its rim or along the way.
        if (Math.abs(t - reach) >= half - 1 || (row === start && start > from) || (row === end && end < to)) runsOut = true;
        specks.push({ ...placeAt(row, t - reach), reach: SOFT_EDGE + 1 });
      });
      if (!runsOut && specks.length < levels[0]!.length * MOST_SPECKS) found.push(...specks);
    }
    return found;
  }
}
