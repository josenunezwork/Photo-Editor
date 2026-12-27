import { bandOf, between, calmAlong, cheapestWay, type Band, type HandPhoto, type HandPoint, type SnappedPath, type SnapOptions } from './snapPath';

/**
 * The thin line (cable, wire, crack, hair) that a roughly drawn path means. A path by hand strays by up to twenty pixels
 * here and there, but not everywhere to the same side. So the hand looks at the few lines that run near it, learns the
 * color of each, and takes the one that is seen best along the whole path for the little the path has to move.
 */
export interface SnappedLine extends SnappedPath {
  /** Width of the thin line at each point, in photo pixels. */
  readonly widths: number[];
  /** 0 to 1 at each point: how clearly the photo shows the line there. Low where something lies across it. */
  readonly clear: number[];
}

/** So many lines near the path are compared. */
const CANDIDATES = 3;
/** A path that strays by this much on average, or to one side by this much, is as bad as a line that is nowhere seen. */
const STRAY = 34, ONE_SIDE = 22;
/** Stations on either side that say what color the line has here. */
const AROUND = 24;
/** Seen this well on average, a line is plain to see; the grain of wood or a wave gives a path without a line up to 0.27. */
const PLAIN = 0.45, NOTHING = 0.17;
/** What the path itself counts where no line is seen. */
const TOLD = 0.02;
/** Stations on either side that are averaged to see where the line ends and the ground begins. */
const EVEN = 5;
/** Once the line is known, it lies this close to where it was found. */
const CLOSE = 6;

const middleTyped = (buf: Float32Array, len: number): number => {
  if (len <= 0) return 0;
  const view = buf.subarray(0, len);
  view.sort();
  return view[len >> 1]!;
};
const apart = (a: Float32Array, i: number, b: Float32Array, j: number): number => Math.hypot(a[i * 3]! - b[j * 3]!, a[i * 3 + 1]! - b[j * 3 + 1]!, a[i * 3 + 2]! - b[j * 3 + 2]!);

/** Mean color of the stations around each one; `main` where none of them counts. */
function calmed(values: Float32Array, n: number, around: number, main: ArrayLike<number>, weight?: Float32Array): Float32Array {
  const out = Float32Array.from({ length: n * 3 }, (_, i) => main[i % 3]!);
  for (let i = 0; i < n; i += 1) {
    let sum = 1;
    for (let j = Math.max(0, i - around); j <= Math.min(n - 1, i + around); j += 1) {
      const share = (weight ? weight[j]! : 1) * (1 - Math.abs(j - i) / (around + 1));
      if (!share) continue;
      sum += share;
      for (let c = 0; c < 3; c += 1) out[i * 3 + c]! += values[j * 3 + c]! * share;
    }
    for (let c = 0; c < 3; c += 1) out[i * 3 + c]! /= sum;
  }
  return out;
}

/** The calmest course through `course` where `trust` is high; where it is low, a gentle bend that leans to the path it was told. */
function steady(course: ArrayLike<number>, trust: ArrayLike<number>, stiff: number): Float64Array {
  const n = course.length, a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), x = new Float64Array(n);
  for (let i = 0; i < n; i++) { a[i] = trust[i]! + TOLD * (1 - Math.min(1, trust[i]!)) ** 4; x[i] = trust[i]! * course[i]!; }
  for (let i = 1; i < n - 1; i++) { a[i - 1]! += stiff; a[i]! += 4 * stiff; a[i + 1]! += stiff; b[i - 1]! -= 2 * stiff; b[i]! -= 2 * stiff; c[i - 1]! += stiff; }
  for (let i = 0; i < n - 1; i++) {
    const f = b[i]! / a[i]!, g = c[i]! / a[i]!;
    a[i + 1]! -= f * b[i]!; b[i + 1]! -= f * c[i]!; x[i + 1]! -= f * x[i]!;
    if (i + 2 < n) { a[i + 2]! -= g * c[i]!; x[i + 2]! -= g * x[i]!; }
  }
  for (let i = n - 1; i >= 0; i--) x[i] = (x[i]! - (i + 1 < n ? b[i]! * x[i + 1]! : 0) - (i + 2 < n ? c[i]! * x[i + 2]! : 0)) / a[i]!;
  return x;
}

/** The color of the ground at each station: the middle one across the band. */
function groundOf({ n, k }: Band, colors: Float32Array): Float32Array {
  const step = Math.max(1, Math.floor(k / 40)), rows = new Float32Array(n * 3);
  const scratch = new Float32Array(Math.ceil(k / step) + 1);
  for (let i = 0; i < n; i += 1) {
    const base = i * k * 3;
    for (let c = 0; c < 3; c += 1) {
      let len = 0;
      for (let o = 0; o < k; o += step) scratch[len++] = colors[base + o * 3 + c]!;
      rows[i * 3 + c] = middleTyped(scratch, len);
    }
  }
  return calmed(rows, n, 8, rows);
}

interface Sight { readonly seen: Float32Array; readonly wide: Uint16Array; readonly own: Float32Array; readonly beside: Float32Array }

/**
 * At every place of the band: how much it looks like the middle of a thin line, of what width and color. The answer
 * leaves out the lines that are `taken`, so that what lies close beside them can be seen.
 */
function sightOf({ n, k }: Band, colors: Float32Array, ground: Float32Array, reach: number, widest: number, single: boolean): (taken: readonly Uint16Array[]) => Sight {
  const places = reach * 2 + 1, start = (k - places) / 2, k3 = k * 3, row = (k + 1) * 3;
  const widths: number[] = [];
  for (let w = 2; w <= widest; w = Math.max(w + 1, Math.round(w * 1.25))) widths.push(w);
  const nw = widths.length, wSide = new Int32Array(nw), wA = new Int32Array(places * nw);
  for (let j = 0; j < nw; j += 1) {
    const w = widths[j]!;
    wSide[j] = Math.max(2, Math.min(6, Math.round(w * 0.7)));
    for (let p = 0; p < places; p += 1) wA[p * nw + j] = Math.round(start + p + 0.5 - w / 2);
  }
  const sums = new Float64Array(single ? row : n * row), squares = new Float64Array(row);
  const values = single ? null : new Float32Array(n * places * nw);
  const sSeen = single ? new Float32Array(n * places) : null, sWide = single ? new Uint16Array(n * places).fill(2) : null;
  const sOwn = single ? new Float32Array(n * places * 3) : null, sBeside = single ? new Float32Array(n * places * 3) : null;
  const writeOwn = (sumsOff: number, at: number, pOff: number, j: number, outOwn: Float32Array, outBeside: Float32Array) => {
    const w = widths[j]!, a = wA[pOff + j]!, b = a + w, side = wSide[j]!, o3 = at * 3;
    for (let c = 0; c < 3; c += 1) {
      outOwn[o3 + c] = (sums[sumsOff + b * 3 + c]! - sums[sumsOff + a * 3 + c]!) / w;
      outBeside[o3 + c] = (sums[sumsOff + (a - 1) * 3 + c]! - sums[sumsOff + (a - side - 1) * 3 + c]! + sums[sumsOff + (b + side + 1) * 3 + c]! - sums[sumsOff + (b + 1) * 3 + c]!) / (2 * side);
    }
  };
  for (let i = 0; i < n; i += 1) {
    const s = single ? 0 : i * row, cBase = i * k3;
    sums[s] = sums[s + 1] = sums[s + 2] = squares[0] = squares[1] = squares[2] = 0;
    for (let o = 0; o < k3; o += 1) { const v = colors[cBase + o]!; sums[s + o + 3] = sums[s + o]! + v; squares[o + 3] = squares[o]! + v * v; }
    for (let p = 0; p < places; p += 1) {
      const at = i * places + p, pOff = p * nw, vBase = at * nw;
      let top = 0, chosen = -1;
      for (let j = 0; j < nw; j += 1) {
        const w = widths[j]!, a = wA[pOff + j]!, b = a + w, side = wSide[j]!;
        if (a - side - 1 < 0 || b + side + 1 > k) continue;
        // Unlike on both sides, in the same way, and of one color within: an edge differs on one side only.
        let toLeft = 0, toRight = 0, same = 0, spread = 0;
        for (let c = 0; c < 3; c += 1) {
          const m = (sums[s + b * 3 + c]! - sums[s + a * 3 + c]!) / w;
          const l = m - (sums[s + (a - 1) * 3 + c]! - sums[s + (a - side - 1) * 3 + c]!) / side;
          const r = m - (sums[s + (b + side + 1) * 3 + c]! - sums[s + (b + 1) * 3 + c]!) / side;
          toLeft += l * l; toRight += r * r; same += l * r;
          const sp = (squares[b * 3 + c]! - squares[a * 3 + c]!) / w - m * m;
          if (sp > 0) spread += sp;
        }
        if (same <= 0) continue;
        const both = Math.sqrt(toLeft < toRight ? toLeft : toRight);
        const val = both * both / (both + 1.4 * Math.sqrt(spread) + 1e-4) * Math.min(1, 1.6 * both / Math.sqrt(Math.max(toLeft, toRight, 1e-8))) * Math.min(1, 0.85 + 0.015 * w);
        if (values) values[vBase + j] = val;
        else if (val > top) { top = val; chosen = j; }
      }
      if (!values && chosen >= 0) { sSeen![at] = top; sWide![at] = widths[chosen]!; writeOwn(0, at, pOff, chosen, sOwn!, sBeside!); }
    }
  }
  let grain = 0;
  const finish = (seen: Float32Array, wide: Uint16Array, own: Float32Array, beside: Float32Array): Sight => {
    // On a smooth wall a faint line is clear, among the grain of wood it is not.
    if (!grain) {
      const sample = new Float32Array(Math.ceil(seen.length / 7));
      for (let at = 0, idx = 0; at < seen.length; at += 7) sample[idx++] = seen[at]!;
      grain = Math.min(0.08, 0.012 + 3 * middleTyped(sample, sample.length));
    }
    const out = new Float32Array(seen.length);
    for (let i = 0; i < n; i += 1) {
      const g0 = ground[i * 3]!, g1 = ground[i * 3 + 1]!, g2 = ground[i * 3 + 2]!;
      for (let p = 0; p < places; p += 1) {
        const at = i * places + p, top = seen[at]!;
        if (!top) continue;
        // A strip of ground between two wires looks like a line too, but it has the color of the ground.
        const g = Math.hypot(own[at * 3]! - g0, own[at * 3 + 1]! - g1, own[at * 3 + 2]! - g2);
        out[at] = top / (top + grain) * g / (g + 0.012);
      }
    }
    return { seen: out, wide, own, beside };
  };
  if (single) { const ready = finish(sSeen!, sWide!, sOwn!, sBeside!); return () => ready; }
  return (taken) => {
    const seen = new Float32Array(n * places), wide = new Uint16Array(n * places).fill(2), own = new Float32Array(n * places * 3), beside = new Float32Array(n * places * 3);
    for (let i = 0; i < n; i += 1) for (let p = 0; p < places; p += 1) {
      const at = i * places + p, first = at * nw, pOff = p * nw;
      let top = 0, chosen = -1;
      for (let j = 0; j < nw; j += 1) {
        const val = values![first + j]!;
        if (!(val > top)) continue;
        const a = wA[pOff + j]!, b = a + widths[j]!;
        if (taken.some((line) => a < line[i * 2 + 1]! && b > line[i * 2]!)) continue;
        top = val; chosen = j;
      }
      if (chosen < 0) continue;
      seen[at] = top; wide[at] = widths[chosen]!; writeOwn(i * row, at, pOff, chosen, own, beside);
    }
    return finish(seen, wide, own, beside);
  };
}

/**
 * How wide the line is around its found middle, and where its middle really is: outwards on both sides to where the
 * ground begins. The light along a cable is a line within a line, so the clearest line alone does not say it.
 */
function girthOf({ n, k }: Band, colors: Float32Array, ground: Float32Array, offsets: Float64Array, most: number): { readonly widths: number[]; readonly shift: number[] } {
  const steps = Math.ceil(most * 2), wide = steps * 2 + 1, across = new Float32Array(n * wide), mean = [0, 0, 0];
  for (let j = 0; j < wide; j += 1) {
    const at = (i: number, c: number) => {
      const q = Math.min(n - 1, Math.max(0, i)), f = Math.min(k - 1, Math.max(0, (k - 1) / 2 + offsets[q]! + (j - steps) / 2)), a = f | 0, a1 = Math.min(k - 1, a + 1);
      return colors[(q * k + a) * 3 + c]! * (1 - f + a) + colors[(q * k + a1) * 3 + c]! * (f - a) - ground[q * 3 + c]!;
    };
    for (let i = 0; i < n; i += 1) {
      // Over a stretch of line the grain of the ground evens out, the line does not.
      for (let c = 0; c < 3; c += 1) if (i) mean[c]! += at(i + EVEN, c) - at(i - EVEN - 1, c); else { mean[c] = 0; for (let q = -EVEN; q <= EVEN; q += 1) mean[c]! += at(q, c); }
      across[i * wide + j] = Math.hypot(mean[0]!, mean[1]!, mean[2]!);
    }
  }
  const half = [-1, 1].map((way) => Float32Array.from({ length: n }, (_, i) => {
    const at = (o: number) => across[i * wide + steps + way * o]!, peak = Math.max(at(0), at(1), at(-1));
    for (let o = 1; o < steps; o += 1) if (at(o) < peak * 0.35 && at(o + 1) < peak * 0.35) return (o - (peak * 0.35 - at(o)) / Math.max(1e-6, at(o - 1) - at(o))) / 2;
    return NaN;
  }));
  // Where something lies across the line or against one side of it, its neighborhood says how wide it is.
  const scratch = new Float32Array(25);
  const near = (list: Float32Array, i: number) => {
    let len = 0;
    for (let q = Math.max(0, i - 12); q <= Math.min(n - 1, i + 12); q += 1) { const v = list[q]!; if (v === v) scratch[len++] = v; }
    return len >= 6 ? middleTyped(scratch, len) : NaN;
  };
  const sides = Array.from({ length: n }, (_, i) => [near(half[0]!, i), near(half[1]!, i)] as const);
  return { widths: sides.map(([l, r]) => (l === l && r === r ? l + r : 2 * (l === l ? l : r === r ? r : 1))), shift: sides.map(([l, r]) => (l === l && r === r ? (r - l) / 2 : 0)) };
}

export function snapToLine(photo: HandPhoto, rough: readonly HandPoint[], options: SnapOptions & { readonly widest?: number; readonly every?: number; readonly close?: boolean } = {}): SnappedLine {
  const closed = options.closed ?? false, reach = Math.max(2, Math.round(options.reach ?? 12)), widest = Math.max(2, Math.round(options.widest ?? 24)), close = options.close ?? reach <= CLOSE;
  const band = bandOf(photo, rough, closed, reach + widest + 4, options.every), { n } = band;
  if (n < 4) return { points: [...rough], widths: rough.map(() => 1), clear: rough.map(() => 0), moved: 0, sure: 0 };
  const colors = calmAlong(band.colors, n, band.k, closed), places = reach * 2 + 1, cost = new Float32Array(n * places), shown = new Float32Array(n * places), away = (p: number) => ((p - reach) / 10) ** 2, ground = groundOf(band, colors), look = sightOf(band, colors, ground, reach, widest, close);
  const middle = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
  let best: { offsets: Float64Array; widths: number[]; clear: number[]; score: number; mean: number } | null = null;
  for (let round = 0, taken: Uint16Array[] = []; round < (close ? 1 : CANDIDATES); round += 1) {
    const { seen, wide, own, beside } = look(taken);
    for (let at = 0; at < n * places; at += 1) cost[at] = 1 - seen[at]! + 0.02 * away(at % places);
    let way = cheapestWay(cost, n, places, 2, 0.04, closed);
    const all = Array.from(way, (p, i) => i * places + p), sure = all.filter((at) => seen[at]! >= 0.3), list = sure.length >= Math.max(4, n * 0.1) ? sure : all;
    const main = Float32Array.from([0, 1, 2], (c) => middle(list.map((at) => own[at * 3 + c]!))), color = new Float32Array(n * 3), weight = new Float32Array(n);
    const own1 = Math.min(0.25, Math.max(0.08, 3 * middle(list.map((at) => apart(own, at, main, 0)))));
    for (const at of list) { const i = (at / places) | 0; for (let c = 0; c < 3; c += 1) color[i * 3 + c] = own[at * 3 + c]!; weight[i] = apart(own, at, main, 0) < own1 ? 1 : 0; }
    // Now that its color is known, the line is followed by it, past crossings and stronger things beside it.
    const like = calmed(color, n, AROUND, main, weight), vary = Math.min(0.12, Math.max(0.05, 3 * middle(list.map((at) => apart(own, at, like, (at / places) | 0)))));
    for (let at = 0; at < n * places; at += 1) {
      const i = (at / places) | 0, fits = Math.exp(-((apart(own, at, like, i) / vary) ** 2)), stands = apart(beside, at, like, i);
      shown[at] = fits * Math.max(seen[at]!, 0.8 * stands / (stands + 0.08) * Math.min(1, seen[at]! / 0.15));
      cost[at] = 1 - shown[at]! + 0.01 * away(at % places);
    }
    way = cheapestWay(cost, n, places, 2, 0.045, closed);
    const price = (i: number, p: number) => cost[i * places + Math.min(places - 1, Math.max(0, p))]!, clear = Array.from(way, (p, i) => shown[i * places + p]!), mean = clear.reduce((sum, v) => sum + v, 0) / n;
    const offsets = steady(Array.from(way, (p, i) => p - reach + between(price(i, p - 1), price(i, p), price(i, p + 1))), clear.map((v) => v * v), reach > CLOSE ? 40 : 4);
    const stray = offsets.reduce((sum, o) => sum + o * o, 0) / n, side = offsets.reduce((sum, o) => sum + o, 0) / n, score = mean - stray / STRAY ** 2 - (side / ONE_SIDE) ** 2;
    if (!best || score > best.score) best = { offsets, widths: Array.from(way, (p, i) => wide[i * places + p]!), clear, score, mean };
    if (close) break;
    const body = new Uint16Array(n * 2), start = (band.k - places) / 2;
    way.forEach((p, i) => { const half = wide[i * places + p]! / 2; body[i * 2] = Math.max(0, Math.round(start + p + 0.5 - half) - 1); body[i * 2 + 1] = Math.round(start + p + 0.5 + half) + 1; });
    taken = [...taken, body];
  }
  const { offsets, widths, clear, mean } = best!, on = (o: ArrayLike<number>) => band.stations.map((p, i) => ({ x: p.x + band.normals[i]!.x * o[i]!, y: p.y + band.normals[i]!.y * o[i]! }));
  if (!close) {
    // Found from afar; from close by its bends and its width show exactly.
    const known = middle(widths.filter((_, i) => clear[i]! >= 0.3)) || widest;
    return { ...snapToLine(photo, on(offsets), { closed, reach: CLOSE, every: options.every, widest: Math.min(widest, known * 2 + 6) }), moved: offsets.reduce((sum, o) => sum + Math.abs(o), 0) / n };
  }
  const { widths: girth, shift } = girthOf(band, colors, ground, offsets, widest / 2 + 3), exact = offsets.map((o, i) => o + shift[i]!);
  return { points: on(exact), widths: girth, clear, moved: exact.reduce((sum, o) => sum + Math.abs(o), 0) / n, sure: Math.min(1, Math.max(0, (mean - NOTHING) / (PLAIN - NOTHING))) };
}
