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

export interface SnappedLine extends SnappedPath {
  /** Width of the thin line at each point, in photo pixels. */
  readonly widths: number[];
}

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

/** Cube-root light and two opponent colors, about evenly spaced for the eye. */
function eyeColor(photo: HandPhoto, x: number, y: number, out: Float32Array, at: number): void {
  const { width, height, data } = photo;
  const fx = Math.min(width - 1.001, Math.max(0, x - 0.5)), fy = Math.min(height - 1.001, Math.max(0, y - 0.5));
  const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, row = y0 * width;
  const a = (row + x0) * 4, b = a + 4, c = a + width * 4, d = c + 4;
  const wa = (1 - tx) * (1 - ty), wb = tx * (1 - ty), wc = (1 - tx) * ty, wd = tx * ty;
  const r = LINEAR[data[a]!]! * wa + LINEAR[data[b]!]! * wb + LINEAR[data[c]!]! * wc + LINEAR[data[d]!]! * wd;
  const g = LINEAR[data[a + 1]!]! * wa + LINEAR[data[b + 1]!]! * wb + LINEAR[data[c + 1]!]! * wc + LINEAR[data[d + 1]!]! * wd;
  const l = LINEAR[data[a + 2]!]! * wa + LINEAR[data[b + 2]!]! * wb + LINEAR[data[c + 2]!]! * wc + LINEAR[data[d + 2]!]! * wd;
  const L = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * l), M = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * l), S = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * l);
  out[at] = 0.2105 * L + 0.7936 * M - 0.0041 * S;
  out[at + 1] = 2 * (1.978 * L - 2.4286 * M + 0.4506 * S);
  out[at + 2] = 2 * (0.0259 * L + 0.7828 * M - 0.8087 * S);
}

/** The same line with points `spacing` apart. */
export function evenPoints(line: readonly HandPoint[], spacing: number, closed: boolean): HandPoint[] {
  const source = closed && line.length > 2 ? [...line, line[0]!] : line;
  if (source.length < 2) return [...source];
  const at = [0];
  for (let i = 1; i < source.length; i++) at.push(at[i - 1]! + Math.hypot(source[i]!.x - source[i - 1]!.x, source[i]!.y - source[i - 1]!.y));
  const total = at.at(-1)!;
  if (!(total > 0)) return [source[0]!];
  const steps = Math.max(closed ? 8 : 1, Math.round(total / spacing)), out: HandPoint[] = [];
  for (let k = 0, i = 1; k < (closed ? steps : steps + 1); k++) {
    const want = total * k / steps;
    while (i < source.length - 1 && at[i]! < want) i++;
    const span = at[i]! - at[i - 1]!, t = span > 0 ? (want - at[i - 1]!) / span : 0;
    out.push({ x: source[i - 1]!.x + (source[i]!.x - source[i - 1]!.x) * t, y: source[i - 1]!.y + (source[i]!.y - source[i - 1]!.y) * t });
  }
  return out;
}

/** Unit normals, from the direction over a few stations so that a corner of the rough line does not flip them. */
function normalsOf(stations: readonly HandPoint[], closed: boolean, over: number): HandPoint[] {
  const n = stations.length, pick = (i: number) => stations[closed ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i))]!;
  return stations.map((_, i) => {
    let dx = 0, dy = 0;
    for (let k = 1; k <= over; k++) { const a = pick(i - k), b = pick(i + k); dx += b.x - a.x; dy += b.y - a.y; }
    const length = Math.hypot(dx, dy) || 1;
    return { x: -dy / length, y: dx / length };
  });
}

/** The cheapest way through a band of `n` stations with `k` places each, one place per station, at most `slope` places apart. */
function cheapestWay(cost: Float32Array, n: number, k: number, slope: number, bend: number, closed: boolean): Int16Array {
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

const STATION = 2, SIDE = 5;

interface Band { readonly stations: HandPoint[]; readonly normals: HandPoint[]; readonly colors: Float32Array; readonly n: number; readonly k: number; readonly middle: number }

/** Colors across the rough line: `k` samples one pixel apart along each station's normal. */
function bandOf(photo: HandPhoto, line: readonly HandPoint[], closed: boolean, half: number): Band {
  const stations = evenPoints(line, STATION, closed), normals = normalsOf(stations, closed, 6), n = stations.length, k = half * 2 + 1;
  const colors = new Float32Array(n * k * 3);
  for (let i = 0; i < n; i++) for (let o = 0; o < k; o++) eyeColor(photo, stations[i]!.x + normals[i]!.x * (o - half), stations[i]!.y + normals[i]!.y * (o - half), colors, (i * k + o) * 3);
  return { stations, normals, colors, n, k, middle: half };
}

/** Running mean along the line, so one speck or thread does not count as an edge. */
function calmAlong(colors: Float32Array, n: number, k: number, closed: boolean): Float32Array {
  const out = new Float32Array(colors.length), weights = [0.25, 0.5, 0.25];
  for (let i = 0; i < n; i++) for (let w = -1; w <= 1; w++) {
    const j = closed ? (i + w + n) % n : Math.min(n - 1, Math.max(0, i + w)), share = weights[w + 1]!;
    for (let c = 0; c < k * 3; c++) out[i * k * 3 + c] += colors[j * k * 3 + c]! * share;
  }
  return out;
}

const apart = (c: Float32Array, a: number, b: number) => { const l = c[a]! - c[b]!, m = c[a + 1]! - c[b + 1]!, s = c[a + 2]! - c[b + 2]!; return Math.sqrt(l * l + m * m + s * s); };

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
const between = (before: number, best: number, after: number): number => {
  const bend = before - 2 * best + after;
  return Math.abs(bend) < 1e-9 ? 0 : Math.max(-0.5, Math.min(0.5, 0.5 * (before - after) / bend));
};

/** The edge of a thing near a roughly drawn outline. */
export function snapToEdge(photo: HandPhoto, rough: readonly HandPoint[], options: SnapOptions = {}): SnappedPath {
  const closed = options.closed ?? false, reach = Math.max(2, Math.round(options.reach ?? 12));
  const half = reach + SIDE + 6, band = bandOf(photo, rough, closed, half), { n, k } = band;
  if (n < 4) return { points: [...rough], moved: 0, sure: 0 };
  const colors = calmAlong(band.colors, n, k, closed);
  // What each side looks like hereabouts: the median-like mean of the samples just past the reach, over a stretch of line.
  const stretch = 12, near = new Float32Array(n * 3), far = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
    let a = 0, b = 0, count = 0;
    for (let w = -stretch; w <= stretch; w += 3) {
      const j = closed ? (i + w + n) % n : Math.min(n - 1, Math.max(0, i + w));
      for (let d = 0; d < 6; d++) { a += colors[(j * k + d) * 3 + c]!; b += colors[(j * k + k - 1 - d) * 3 + c]!; count++; }
    }
    near[i * 3 + c] = a / count; far[i * 3 + c] = b / count;
  }
  const places = reach * 2 + 1, start = half - reach, cost = new Float32Array(n * places), strength = new Float32Array(n * places);
  const mean = new Float32Array(6);
  let clear = 0;
  for (let i = 0; i < n; i++) {
    const sides = Math.hypot(near[i * 3]! - far[i * 3]!, near[i * 3 + 1]! - far[i * 3 + 1]!, near[i * 3 + 2]! - far[i * 3 + 2]!);
    let best = 0;
    for (let p = 0; p < places; p++) {
      const o = start + p;
      mean.fill(0);
      for (let d = 1; d <= SIDE; d++) for (let c = 0; c < 3; c++) {
        const share = d <= 2 ? 0.3 : 0.4 / 3;
        mean[c] += colors[(i * k + o - d) * 3 + c]! * share; mean[c + 3] += colors[(i * k + o + d) * 3 + c]! * share;
      }
      const jump = apart(mean, 0, 3);
      // The edge that has this side's color on this side and that side's on that side beats a stronger one inside a pattern.
      const fit = sides < 0.02 ? 0 : (Math.hypot(mean[0]! - far[i * 3]!, mean[1]! - far[i * 3 + 1]!, mean[2]! - far[i * 3 + 2]!) - Math.hypot(mean[0]! - near[i * 3]!, mean[1]! - near[i * 3 + 1]!, mean[2]! - near[i * 3 + 2]!)
        + Math.hypot(mean[3]! - near[i * 3]!, mean[4]! - near[i * 3 + 1]!, mean[5]! - near[i * 3 + 2]!) - Math.hypot(mean[3]! - far[i * 3]!, mean[4]! - far[i * 3 + 1]!, mean[5]! - far[i * 3 + 2]!)) / (2 * sides);
      strength[i * places + p] = Math.min(1, jump / 0.14);
      const value = strength[i * places + p]! * (0.55 + 0.45 * Math.max(0, fit));
      if (value > best) best = value;
      const away = (p - reach) / reach;
      cost[i * places + p] = 1 - value + 0.12 * away * away;
    }
    clear += best;
  }
  const way = cheapestWay(cost, n, places, 2, 0.05, closed);
  const at = (i: number, p: number) => cost[i * places + Math.min(places - 1, Math.max(0, p))]!;
  const shifted = Int16Array.from(way, p => p + start);
  const { points, moved } = placed(band, shifted, (i, o) => between(at(i, o - start - 1), at(i, o - start), at(i, o - start + 1)));
  return { points: calmLine(points, closed, 2), moved, sure: clear / n };
}

/** The middle of a thin line (cable, wire, crack, hair) near a roughly drawn one, and how wide it is there. */
export function snapToLine(photo: HandPhoto, rough: readonly HandPoint[], options: SnapOptions & { readonly widest?: number } = {}): SnappedLine {
  const closed = options.closed ?? false, reach = Math.max(2, Math.round(options.reach ?? 12)), widest = Math.max(2, Math.round(options.widest ?? 24));
  const half = reach + widest + 4, band = bandOf(photo, rough, closed, half), { n, k } = band;
  if (n < 4) return { points: [...rough], widths: rough.map(() => 1), moved: 0, sure: 0 };
  const colors = calmAlong(band.colors, n, k, closed), sums = new Float64Array((k + 1) * 3);
  const widths: number[] = [];
  for (let w = 2; w <= widest; w = Math.max(w + 1, Math.round(w * 1.3))) widths.push(w);
  const places = reach * 2 + 1, start = half - reach, cost = new Float32Array(n * places), wide = new Float32Array(n * places), tops = new Float32Array(places);
  let clear = 0;
  for (let i = 0; i < n; i++) {
    for (let o = 0; o < k; o++) for (let c = 0; c < 3; c++) sums[(o + 1) * 3 + c] = sums[o * 3 + c]! + colors[(i * k + o) * 3 + c]!;
    const mean = (a: number, b: number, c: number) => (sums[b * 3 + c]! - sums[a * 3 + c]!) / (b - a);
    let best = 0;
    for (let p = 0; p < places; p++) {
      const o = start + p;
      let top = 0, chosen = 2;
      for (const w of widths) {
        const a = Math.max(0, Math.round(o + 0.5 - w / 2)), b = Math.min(k, a + w), side = Math.max(2, Math.min(6, Math.round(w * 0.7)));
        if (a - side - 1 < 0 || b + side + 1 > k) continue;
        // Unlike on both sides, and unlike in the same way: an edge differs on one side only.
        let toLeft = 0, toRight = 0, same = 0;
        for (let c = 0; c < 3; c++) {
          const m = mean(a, b, c), l = m - mean(a - side - 1, a - 1, c), r = m - mean(b + 1, b + 1 + side, c);
          toLeft += l * l; toRight += r * r; same += l * r;
        }
        const both = Math.min(Math.sqrt(toLeft), Math.sqrt(toRight));
        const value = same <= 0 ? 0 : both * Math.min(1, 0.8 + 0.02 * w);
        if (value > top) { top = value; chosen = w; }
      }
      tops[p] = top; wide[i * places + p] = chosen;
    }
    // Clear enough is as good as very clear, so that a bright thing crossing the line does not pull it away. But beside
    // the middle of a line the same line still shows, only weaker: compared with its own middle, that is worth less.
    for (let p = 0; p < places; p++) {
      let near = 0;
      for (let q = Math.max(0, p - 5); q <= Math.min(places - 1, p + 5); q++) near = Math.max(near, tops[q]!);
      const value = near ? Math.min(1, tops[p]! / 0.12) * tops[p]! / near : 0, away = (p - reach) / reach;
      cost[i * places + p] = 1 - value + 0.08 * away * away;
      if (value > best) best = value;
    }
    clear += best;
  }
  const way = cheapestWay(cost, n, places, 2, 0.04, closed);
  const at = (i: number, p: number) => cost[i * places + Math.min(places - 1, Math.max(0, p))]!;
  const shifted = Int16Array.from(way, p => p + start);
  const { points, moved } = placed(band, shifted, (i, o) => between(at(i, o - start - 1), at(i, o - start), at(i, o - start + 1)));
  const raw = Array.from(way, (p, i) => wide[i * places + p]!);
  // A crossing or a glint changes the width at one place only: the middle one of the neighbourhood is the line's own.
  const own = raw.map((_, i) => { const around = []; for (let w = -8; w <= 8; w++) around.push(raw[closed ? (i + w + n) % n : Math.min(n - 1, Math.max(0, i + w))]!); return around.sort((a, b) => a - b)[8]!; });
  return { points: calmLine(points, closed, 3), widths: own, moved, sure: clear / n };
}

/** Takes the one-pixel steps out of a snapped line without rounding its corners by more than about a pixel. */
export function calmLine(points: readonly HandPoint[], closed: boolean, rounds: number): HandPoint[] {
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
  const mean = (x0: number, y0: number, x1: number, y1: number, c: number) => {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(side, x1); y1 = Math.min(side, y1);
    return (whole[(y1 * (side + 1) + x1) * 3 + c]! - whole[(y0 * (side + 1) + x1) * 3 + c]! - whole[(y1 * (side + 1) + x0) * 3 + c]! + whole[(y0 * (side + 1) + x0) * 3 + c]!) / Math.max(1, (x1 - x0) * (y1 - y0));
  };
  /** How far a color is from every mix of two others: at an edge or on a slope the middle is a mix of its two sides, a spot never is. */
  const beside = (inner: readonly number[], a: readonly number[], b: readonly number[]) => {
    let long = 0, along = 0;
    for (let c = 0; c < 3; c++) { long += (b[c]! - a[c]!) ** 2; along += (inner[c]! - a[c]!) * (b[c]! - a[c]!); }
    const t = long > 0 ? Math.min(1, Math.max(0, along / long)) : 0;
    return Math.hypot(...inner.map((value, c) => value - a[c]! - (b[c]! - a[c]!) * t));
  };
  let best = 0, found: (HandPoint & { radius: number }) | null = null;
  for (let r = 1; r <= largest; r = Math.max(r + 1, Math.round(r * 1.35))) for (let y = half - reach; y <= half + reach; y++) for (let x = half - reach; x <= half + reach; x++) {
    const away = Math.hypot(x - half, y - half);
    if (away > reach) continue;
    const near = Math.ceil(r * 1.3), far = Math.ceil(r * 2.1) + 1, wide = Math.max(1, r), core = Math.max(0, Math.round(r * 0.8)), of = (x0: number, y0: number, x1: number, y1: number) => [0, 1, 2].map((c) => mean(x0, y0, x1, y1, c));
    const inner = of(x - core, y - core, x + core + 1, y + core + 1);
    const across = beside(inner, of(x - far + 1, y - wide, x - near, y + wide + 1), of(x + near + 1, y - wide, x + far, y + wide + 1));
    const differs = across && Math.min(across, beside(inner, of(x - wide, y - far + 1, x + wide + 1, y - near), of(x - wide, y + near + 1, x + wide + 1, y + far)));
    const value = differs * Math.sqrt(r) * (1 - 0.35 * away / reach);
    if (value > best) { best = value; found = { x: rough.x + x - half, y: rough.y + y - half, radius: r }; }
  }
  return best > 0.045 ? found : null;
}
