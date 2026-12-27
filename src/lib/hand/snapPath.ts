import { LINEAR } from './patch';

/**
 * Feels for the exact place of a line that was only drawn roughly, by an AI or by a person: along the edge of a thing,
 * or along a thin line such as a cable. Everything happens inside a narrow band around the rough line, so the result
 * never runs off to a stronger edge elsewhere. Pure: no canvas, no GPU.
 */

export interface HandPhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
export interface HandPoint { readonly x: number; readonly y: number }

export interface SnapOptions {
  /** The rough line closes on itself. */
  readonly closed?: boolean;
  /** How far, in photo pixels, the exact place may lie from the rough line. */
  readonly reach?: number;
}

export interface SnappedPath {
  readonly points: HandPoint[];
  /** Mean distance the line moved, in photo pixels. */
  readonly moved: number;
  /** 0 to 1: how clearly the photo showed the place. Below about 0.35 the rough line is the better guess. */
  readonly sure: number;
}

const CBRT_N = 4096;
const CBRT = Float32Array.from({ length: CBRT_N + 2 }, (_, i) => Math.cbrt(Math.min(1, i / CBRT_N)));
/** Close to black the root is too steep for a table. */
const cbrtFast = (v: number): number => {
  if (v < 0.004) return Math.cbrt(v);
  if (v >= 1) return 1;
  const f = v * CBRT_N, i = f | 0;
  return CBRT[i]! + (CBRT[i + 1]! - CBRT[i]!) * (f - i);
};

/** Cube-root light and two opponent colors, about evenly spaced for the eye. */
export function eyeColor(photo: HandPhoto, x: number, y: number, out: Float32Array, at: number): void {
  const { width, height, data } = photo;
  const fx = Math.min(width - 1, Math.max(0, x - 0.5)), fy = Math.min(height - 1, Math.max(0, y - 0.5));
  const x0 = fx | 0, y0 = fy | 0, x1 = x0 + 1 < width ? x0 + 1 : x0, y1 = y0 + 1 < height ? y0 + 1 : y0;
  const tx = fx - x0, ty = fy - y0;
  const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4, c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
  const wa = (1 - tx) * (1 - ty), wb = tx * (1 - ty), wc = (1 - tx) * ty, wd = tx * ty;
  const r = LINEAR[data[a]!]! * wa + LINEAR[data[b]!]! * wb + LINEAR[data[c]!]! * wc + LINEAR[data[d]!]! * wd;
  const g = LINEAR[data[a + 1]!]! * wa + LINEAR[data[b + 1]!]! * wb + LINEAR[data[c + 1]!]! * wc + LINEAR[data[d + 1]!]! * wd;
  const l = LINEAR[data[a + 2]!]! * wa + LINEAR[data[b + 2]!]! * wb + LINEAR[data[c + 2]!]! * wc + LINEAR[data[d + 2]!]! * wd;
  const L = cbrtFast(0.4122 * r + 0.5363 * g + 0.0515 * l), M = cbrtFast(0.2119 * r + 0.6807 * g + 0.1074 * l), S = cbrtFast(0.0883 * r + 0.2817 * g + 0.63 * l);
  out[at] = 0.2105 * L + 0.7936 * M - 0.0041 * S;
  out[at + 1] = 2 * (1.978 * L - 2.4286 * M + 0.4506 * S);
  out[at + 2] = 2 * (0.0259 * L + 0.7828 * M - 0.8087 * S);
}

/** Packed perceptual eye-color plane (3 floats per pixel) for the whole photo. */
export function eyePlane(photo: HandPhoto): Float32Array {
  const { width, height, data } = photo;
  const n = width * height;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    const r = LINEAR[data[p]!]!, g = LINEAR[data[p + 1]!]!, b = LINEAR[data[p + 2]!]!;
    const L = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
    const M = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
    const S = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    const o = i * 3;
    out[o] = 0.2105 * L + 0.7936 * M - 0.0041 * S;
    out[o + 1] = 2 * (1.978 * L - 2.4286 * M + 0.4506 * S);
    out[o + 2] = 2 * (0.0259 * L + 0.7828 * M - 0.8087 * S);
  }
  return out;
}

/** The same line with points `spacing` apart. */
export function evenPoints(line: readonly (HandPoint & { readonly press?: number })[], spacing: number, closed: boolean): (HandPoint & { readonly press: number })[] {
  const source = (closed && line.length > 2 ? [...line, line[0]!] : line).map(({ x, y, press = 1 }) => ({ x, y, press }));
  if (source.length < 2) return source;
  const at = [0];
  for (let i = 1; i < source.length; i++) at.push(at[i - 1]! + Math.hypot(source[i]!.x - source[i - 1]!.x, source[i]!.y - source[i - 1]!.y));
  const total = at.at(-1)!;
  if (!(total > 0)) return [source[0]!];
  const steps = Math.max(closed ? 8 : 1, Math.round(total / spacing)), out: (HandPoint & { readonly press: number })[] = [];
  for (let k = 0, i = 1; k < (closed ? steps : steps + 1); k++) {
    const want = total * k / steps;
    while (i < source.length - 1 && at[i]! < want) i++;
    const span = at[i]! - at[i - 1]!, t = span > 0 ? (want - at[i - 1]!) / span : 0, a = source[i - 1]!, b = source[i]!;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, press: a.press + (b.press - a.press) * t });
  }
  return out;
}

/** Unit normals, from the direction over a few stations so that a corner of the rough line does not flip them. */
export function normalsOf(stations: readonly HandPoint[], closed: boolean, over: number): HandPoint[] {
  const n = stations.length, pick = (i: number) => stations[closed ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i))]!;
  return stations.map((_, i) => {
    let dx = 0, dy = 0;
    for (let k = 1; k <= over; k++) { const a = pick(i - k), b = pick(i + k); dx += b.x - a.x; dy += b.y - a.y; }
    const length = Math.hypot(dx, dy) || 1;
    return { x: -dy / length, y: dx / length };
  });
}

/** The cheapest way through a band of `n` stations with `k` places each, one place per station, at most `slope` places apart. */
export function cheapestWay(cost: Float32Array, n: number, k: number, slope: number, bend: number, closed: boolean): Int16Array {
  // A closed line is walked one and a half times; its middle part no longer knows where the walk began.
  const lead = closed ? n >> 2 : 0, total = closed ? n + 2 * lead : n, from = new Int8Array(total * k);
  let now = new Float64Array(k), next = new Float64Array(k);
  const row = (i: number) => (closed ? (((i - lead) % n) + n) % n : i) * k;
  for (let o = 0; o < k; o++) now[o] = cost[row(0) + o]!;
  for (let i = 1; i < total; i++) {
    const base = row(i);
    for (let o = 0; o < k; o++) {
      let best = Infinity, step = 0;
      for (let s = -slope; s <= slope; s++) {
        const p = o + s;
        if (p < 0 || p >= k) continue;
        const value = now[p]! + bend * s * s;
        if (value < best) { best = value; step = s; }
      }
      next[o] = best + cost[base + o]!; from[i * k + o] = step;
    }
    [now, next] = [next, now];
  }
  let o = 0;
  for (let p = 1; p < k; p++) if (now[p]! < now[o]!) o = p;
  const way = new Int16Array(n);
  for (let i = total - 1; i >= 0; i--) {
    if (i >= lead && i < lead + n) way[i - lead] = o;
    o += from[i * k + o]!;
  }
  return way;
}

const STATION = 2;

export interface Band { readonly stations: HandPoint[]; readonly normals: HandPoint[]; readonly colors: Float32Array; readonly n: number; readonly k: number; readonly middle: number }

/** Colors across the rough line: `k` samples one pixel apart along each station's normal. */
export function bandOf(photo: HandPhoto, line: readonly HandPoint[], closed: boolean, half: number, every = STATION): Band {
  const stations = evenPoints(line, every, closed), normals = normalsOf(stations, closed, 6), n = stations.length, k = half * 2 + 1;
  const colors = new Float32Array(n * k * 3);
  for (let i = 0; i < n; i++) for (let o = 0; o < k; o++) eyeColor(photo, stations[i]!.x + normals[i]!.x * (o - half), stations[i]!.y + normals[i]!.y * (o - half), colors, (i * k + o) * 3);
  return { stations, normals, colors, n, k, middle: half };
}

/** Running mean along the line, so one speck or thread does not count as an edge. */
export function calmAlong(colors: Float32Array, n: number, k: number, closed: boolean): Float32Array {
  const out = new Float32Array(colors.length), weights = [0.25, 0.5, 0.25];
  for (let i = 0; i < n; i++) for (let w = -1; w <= 1; w++) {
    const j = closed ? (i + w + n) % n : Math.min(n - 1, Math.max(0, i + w)), share = weights[w + 1]!;
    for (let c = 0; c < k * 3; c++) out[i * k * 3 + c] += colors[j * k * 3 + c]! * share;
  }
  return out;
}

function placed(band: Band, way: Int16Array, fine: (i: number, o: number) => number): { points: HandPoint[]; moved: number } {
  let moved = 0;
  const points = band.stations.map((p, i) => {
    const o = way[i]! + fine(i, way[i]!) - band.middle;
    moved += Math.abs(o);
    return { x: p.x + band.normals[i]!.x * o, y: p.y + band.normals[i]!.y * o };
  });
  return { points, moved: moved / Math.max(1, band.n) };
}

/** Halfway between two samples when the neighbours of the best one say so. */
export const between = (before: number, best: number, after: number): number => {
  const bend = before - 2 * best + after;
  return Math.abs(bend) < 1e-9 ? 0 : Math.max(-0.5, Math.min(0.5, 0.5 * (before - after) / bend));
};

/**
 * Two strips are compared at every possible border, one on each side: thin ones, which fit a narrow rim, and deep ones, in
 * which a pattern shows all of its colors. They reach `ALONG` stations both ways and may lean by so many places from one
 * station to the next, because a rough line seldom runs quite as its edge does.
 */
const THIN = 2, DEEP = 8, ALONG = 4, LEANS = [-1, -0.5, 0, 0.5, 1] as const;
/** The better of the two kinds of strip counts this much, the other one the rest: a stripe alone is no border yet. */
const BETTER = 0.7;
/** What a pixel away from the rough line costs, and a step sideways from one station to the next. */
const AWAY = 0.006, STEP = 0.15;

/**
 * 0 to 1 for every place of the band: of all the difference in the two strips beside it, how much lies between them and not
 * within them. A border between two things counts high even where it is faint. Knit, wood grain and leaves count low however
 * harsh they are.
 */
function borders({ colors, n, k }: Band, closed: boolean): Float32Array {
  const found = new Float32Array(n * k), sums = new Float64Array((k + 1) * 4);
  let share = 0;
  for (let w = -ALONG; w <= ALONG; w++) share += 1 - Math.abs(w) / (ALONG + 1);
  const split = (o: number, deep: number) => {
    const a0 = (o - deep) * 4, a1 = o * 4, b0 = a1 + 4, b1 = b0 + deep * 4, one = 1 / (deep * share);
    let gap = 0, within = (sums[a1 + 3]! - sums[a0 + 3]! + sums[b1 + 3]! - sums[b0 + 3]!) * one;
    for (let c = 0; c < 3; c++) { const a = (sums[a1 + c]! - sums[a0 + c]!) * one, b = (sums[b1 + c]! - sums[b0 + c]!) * one; gap += (a - b) ** 2; within -= a * a + b * b; }
    return gap / (gap + 2 * Math.max(0, within) + 0.0004);
  };
  for (let i = 0; i < n; i++) for (const lean of LEANS) {
    sums.fill(0);
    for (let w = -ALONG; w <= ALONG; w++) {
      const row = (closed ? ((i + w) % n + n) % n : Math.min(n - 1, Math.max(0, i + w))) * k, shift = Math.round(w * lean), part = 1 - Math.abs(w) / (ALONG + 1);
      for (let o = 0; o < k; o++) {
        const at = (row + Math.min(k - 1, Math.max(0, o + shift))) * 3, to = o * 4 + 4, l = colors[at]!, a = colors[at + 1]!, b = colors[at + 2]!;
        sums[to]! += l * part; sums[to + 1]! += a * part; sums[to + 2]! += b * part; sums[to + 3]! += (l * l + a * a + b * b) * part;
      }
    }
    for (let at = 4; at < sums.length; at++) sums[at]! += sums[at - 4]!;
    for (let o = DEEP; o < k - DEEP; o++) {
      const thin = split(o, THIN), deep = split(o, DEEP), value = BETTER * Math.max(thin, deep) + (1 - BETTER) * Math.min(thin, deep);
      if (value > found[i * k + o]!) found[i * k + o] = value;
    }
  }
  return found;
}

/** The border of a thing near a roughly drawn outline: the nearest place where one side as a whole looks unlike the other. */
export function snapToEdge(photo: HandPhoto, rough: readonly HandPoint[], options: SnapOptions = {}): SnappedPath {
  const closed = options.closed ?? false, reach = Math.max(2, Math.round(options.reach ?? 12)), start = DEEP + 1, places = reach * 2 + 1;
  const band = bandOf(photo, rough, closed, reach + start), { n, k } = band;
  if (n < 4) return { points: [...rough], moved: 0, sure: 0 };
  const border = borders(band, closed), cost = new Float32Array(n * places);
  for (let i = 0; i < n; i++) for (let p = 0; p < places; p++) cost[i * places + p] = 1 - border[i * k + start + p]! + AWAY * Math.abs(p - reach);
  const way = cheapestWay(cost, n, places, 2, STEP, closed), at = (i: number, p: number) => cost[i * places + Math.min(places - 1, Math.max(0, p))]!;
  const { points, moved } = placed(band, way.map((p) => p + start), (i, o) => between(at(i, o - start - 1), at(i, o - start), at(i, o - start + 1)));
  return { points: calmLine(points, closed, 2), moved, sure: way.reduce((sum, p, i) => sum + border[i * k + start + p]!, 0) / n };
}

/** Takes the one-pixel steps out of a snapped line without rounding its corners by more than about a pixel. */
function calmLine(points: readonly HandPoint[], closed: boolean, rounds: number): HandPoint[] {
  let line = [...points];
  for (let r = 0; r < rounds; r++) line = line.map((p, i) => {
    const a = line[i - 1] ?? (closed ? line.at(-1)! : null), b = line[i + 1] ?? (closed ? line[0]! : null);
    return a && b ? { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 } : p;
  });
  return line;
}

/** The one small dark or light spot nearest to a rough point, with its radius; null where there is none. */
export function snapToSpot(photo: HandPhoto, rough: HandPoint, options: { readonly reach?: number; readonly largest?: number } = {}): (HandPoint & { readonly radius: number }) | null {
  const reach = Math.round(options.reach ?? 14), largest = options.largest ?? 14, half = Math.ceil(reach + largest * 2.2), side = half * 2 + 1;
  const plane = new Float32Array(side * side * 3), whole = new Float64Array((side + 1) * (side + 1) * 3);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) eyeColor(photo, rough.x + x - half, rough.y + y - half, plane, (y * side + x) * 3);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) for (let c = 0; c < 3; c++) {
    whole[((y + 1) * (side + 1) + x + 1) * 3 + c] = plane[(y * side + x) * 3 + c]! + whole[(y * (side + 1) + x + 1) * 3 + c]! + whole[((y + 1) * (side + 1) + x) * 3 + c]! - whole[(y * (side + 1) + x) * 3 + c]!;
  }
  /** The middle color of a box, given by the corners. */
  const mean = (x0: number, y0: number, x1: number, y1: number, out: Float64Array): void => {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(side, x1); y1 = Math.min(side, y1);
    const a = (y1 * (side + 1) + x1) * 3, b = (y0 * (side + 1) + x1) * 3, c = (y1 * (side + 1) + x0) * 3, d = (y0 * (side + 1) + x0) * 3, count = Math.max(1, (x1 - x0) * (y1 - y0));
    out[0] = (whole[a]! - whole[b]! - whole[c]! + whole[d]!) / count;
    out[1] = (whole[a + 1]! - whole[b + 1]! - whole[c + 1]! + whole[d + 1]!) / count;
    out[2] = (whole[a + 2]! - whole[b + 2]! - whole[c + 2]! + whole[d + 2]!) / count;
  };
  // Asked at every pixel for every size: nothing is allocated here.
  const inner = new Float64Array(3), one = new Float64Array(3), other = new Float64Array(3);
  /** How far the middle is from every mix of the two others: at an edge or on a slope it is a mix of its two sides, a spot never is. */
  const beside = (): number => {
    const d0 = other[0]! - one[0]!, d1 = other[1]! - one[1]!, d2 = other[2]! - one[2]!, i0 = inner[0]! - one[0]!, i1 = inner[1]! - one[1]!, i2 = inner[2]! - one[2]!;
    const long = d0 * d0 + d1 * d1 + d2 * d2, t = long > 0 ? Math.min(1, Math.max(0, (i0 * d0 + i1 * d1 + i2 * d2) / long)) : 0;
    return Math.sqrt((i0 - d0 * t) ** 2 + (i1 - d1 * t) ** 2 + (i2 - d2 * t) ** 2);
  };
  let best = 0, found: (HandPoint & { radius: number }) | null = null;
  for (let r = 1; r <= largest; r = Math.max(r + 1, Math.round(r * 1.35))) {
    const near = Math.ceil(r * 1.3), far = Math.ceil(r * 2.1) + 1, wide = Math.max(1, r), core = Math.max(0, Math.round(r * 0.8)), size = Math.sqrt(r);
    for (let y = half - reach; y <= half + reach; y++) for (let x = half - reach; x <= half + reach; x++) {
      const away = Math.sqrt((x - half) ** 2 + (y - half) ** 2);
      if (away > reach) continue;
      const share = size * (1 - 0.35 * away / reach);
      mean(x - core, y - core, x + core + 1, y + core + 1, inner);
      mean(x - far + 1, y - wide, x - near, y + wide + 1, one); mean(x + near + 1, y - wide, x + far, y + wide + 1, other);
      const across = beside();
      if (!(across * share > best)) continue;
      mean(x - wide, y - far + 1, x + wide + 1, y - near, one); mean(x - wide, y + near + 1, x + wide + 1, y + far, other);
      const value = Math.min(across, beside()) * share;
      if (value > best) { best = value; found = { x: rough.x + x - half, y: rough.y + y - half, radius: r }; }
    }
  }
  return best > 0.045 ? found : null;
}
