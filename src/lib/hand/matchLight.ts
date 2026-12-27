import { LINEAR, middleOfList, type HandPatch } from './patch';
import { missing, shadowRim, type Room } from './shadowRim';
import { boxBlurPlane, type HandRect } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';

/**
 * Light until it matches. A few rough strokes say where; this finds the shape of the shadow (or bright patch) under them,
 * how much light it takes from each color, and what to give back so that the place looks like the same stuff beside it.
 * The photo is read as: light beside it, minus shape times one color step, plus the grain of the stuff. Pure: no canvas, no GPU.
 */

export interface RoughStroke {
  readonly points: readonly HandPoint[];
  /** Full width of the stroke in photo pixels. For an area: over how many pixels it fades out at its rim. */
  readonly width: number;
  /** The points are an outline, and everything inside it is meant. */
  readonly area?: boolean;
}

export interface MatchLightOptions {
  /** The place is lighter than it should be, a glare or a burnt patch, and loses light. */
  readonly bright?: boolean;
  /** Long side of the grid the shape is worked out on. */
  readonly grid?: number;
}

export interface MatchedLight {
  /** The part of the photo that changes, in whole pixels. */
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  /** Where the grid begins in the photo, and the size of its cells in pixels. */
  readonly from: HandPoint;
  readonly cell: HandPoint;
  readonly gridWidth: number;
  readonly gridHeight: number;
  /** Stops that each cell lacks in red, green and blue; for a bright place, has too much. */
  readonly gain: readonly [Float32Array, Float32Array, Float32Array];
  readonly sign: number;
  /** Stops to add to linear red, green and blue in the core. */
  readonly step: readonly [number, number, number];
}

/** How far off the marked rim the true one is looked for, in cells of the coarse grid; one cell is about a 190th of the place. */
const FARTHEST = 14;
/** How much of the photo beside the strokes is read, as a share of their longer side. */
const BESIDE = 0.08;
/** How far a very soft rim may run out beyond the part that is read, in cells of the coarse grid. */
const FARTHEST_OUT = 60;

/** Known values spread smoothly over the cells that have none, from coarse to fine. */
export function spreadKnown(values: readonly Float32Array[], known: Float32Array, w: number, h: number): Float32Array[] {
  interface Level { w: number; h: number; weight: Float32Array; sums: Float32Array[] }
  const levels: Level[] = [{ w, h, weight: known, sums: values.map(v => v.map((x, i) => x * known[i]!)) }];
  while (Math.min(levels.at(-1)!.w, levels.at(-1)!.h) > 3) {
    const last = levels.at(-1)!, nw = Math.ceil(last.w / 2), nh = Math.ceil(last.h / 2);
    const half = (from: Float32Array) => {
      const to = new Float32Array(nw * nh);
      for (let y = 0; y < last.h; y++) for (let x = 0; x < last.w; x++) to[(y >> 1) * nw + (x >> 1)] += from[y * last.w + x]! / 4;
      return to;
    };
    levels.push({ w: nw, h: nh, weight: half(last.weight), sums: last.sums.map(half) });
  }
  let coarse: Float32Array[] | null = null, cw = 0, ch = 0;
  for (const level of levels.reverse()) {
    const total = level.weight.reduce((a, b) => a + b, 0) || 1;
    const next = level.sums.map((sum, c) => {
      const mean = sum.reduce((a, b) => a + b, 0) / total, out = new Float32Array(level.w * level.h);
      for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
        const i = y * level.w + x, k = Math.min(1, level.weight[i]!);
        let below = mean;
        if (coarse) {
          const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) / 2 - 0.5)), fy = Math.min(ch - 1, Math.max(0, (y + 0.5) / 2 - 0.5)), x0 = fx | 0, y0 = fy | 0, x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1), g = coarse[c]!;
          below = (g[y0 * cw + x0]! * (1 - fx + x0) + g[y0 * cw + x1]! * (fx - x0)) * (1 - fy + y0) + (g[y1 * cw + x0]! * (1 - fx + x0) + g[y1 * cw + x1]! * (fx - x0)) * (fy - y0);
        }
        out[i] = k > 0 ? sum[i]! / level.weight[i]! * k + below * (1 - k) : below;
      }
      return boxBlurPlane(out, level.w, level.h, 1, 1, true);
    });
    coarse = next; cw = level.w; ch = level.h;
  }
  return coarse!;
}

/** How many cells each cell lies from the nearest one that is not marked, up to `most`. */
function depthIn(mask: ArrayLike<number>, w: number, h: number, most: number): Uint8Array {
  const d = Uint8Array.from({ length: w * h }, (_, i) => (mask[i] ? most : 0));
  for (const dir of [-1, 1]) for (let y = dir < 0 ? 0 : h - 1; y >= 0 && y < h; y -= dir) for (let x = dir < 0 ? 0 : w - 1; x >= 0 && x < w; x -= dir) {
    const i = y * w + x;
    if (!d[i]) continue;
    if (x + dir >= 0 && x + dir < w) d[i] = Math.min(d[i]!, d[i + dir]! + 1);
    if (y + dir >= 0 && y + dir < h) d[i] = Math.min(d[i]!, d[i + dir * w]! + 1);
  }
  return d;
}

/**
 * A stain has a color, and folds have none: the cells whose color is turned the stain's way are the stain, bays and all,
 * however roughly it was drawn around. Null for a shadow without a color of its own.
 */
function stainUnder(logs: readonly Float32Array[], shape: Float32Array, step: readonly [number, number, number], w: number, h: number): Uint8Array | null {
  const mean = (step[0] + step[1] + step[2]) / 3, tint = step.map((s) => s - mean), strong = tint.reduce((sum, t) => sum + t * t, 0);
  if (strong < 0.06) return null;
  const hue = Float32Array.from(shape, (_, i) => -(logs[0]![i]! * tint[0]! + logs[1]![i]! * tint[1]! + logs[2]![i]! * tint[2]!) / strong);
  const far = depthIn(shape.map((v) => (v < 0.5 ? 1 : 0)), w, h, 200), wide = Math.round(Math.max(w, h) * 0.05), known = Float32Array.from(far, (d) => (d > wide ? 1 : 0));
  if (!known.some((v) => v)) return null;
  const [clean] = spreadKnown([hue], known, w, h), share = boxBlurPlane(hue.map((v, i) => v - clean![i]!), w, h, 2, 2, true);
  // Only what hangs together with the middle of the place, and without holes.
  const out = new Uint8Array(w * h), flood = (from: number[], goes: (i: number) => boolean, mark: number) => { for (let i = from.pop(); i !== undefined; i = from.pop()) { if (out[i] || !goes(i)) continue; out[i] = mark; const x = i % w; if (x) from.push(i - 1); if (x < w - 1) from.push(i + 1); if (i >= w) from.push(i - w); if (i < w * (h - 1)) from.push(i + w); } };
  const inside = depthIn(shape.map((v) => (v >= 0.5 ? 1 : 0)), w, h, 200), deepest = inside.reduce((a, b) => Math.max(a, b), 0);
  flood([...inside.keys()].filter((i) => inside[i]! > deepest / 2), (i) => share[i]! > 0.5 && far[i]! < wide, 1);
  const kept = out.slice(); out.fill(0);
  flood([...out.keys()].filter((i) => i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1), (i) => !kept[i], 1);
  // Hair or a shirt of the stain's own color beside it: then the drawn outline says more.
  let both = 0, either = 0;
  for (let i = 0; i < out.length; i += 1) { const a = out[i] === 0, b = shape[i]! >= 0.5; if (a && b) both += 1; if (a || b) either += 1; }
  return both > 0.75 * either ? out.map((v) => 1 - v) : null;
}

/** Cells under the rim in which a stain may be darker than in its middle, and cells beside it that are measured too. */
const RING = 30, RIM = 6;
/** The softness in cells that this is made for; a softer rim, as in a large photo, reaches farther out. */
const SOFT = 2.5;

/** Stains dry darker along their rim, and no single step says that: what is still left at each depth, all around, is given back too. */
function evenByDepth(logs: readonly Float32Array[], gain: readonly Float32Array[], shape: Float32Array, room: Room, w: number, h: number, soft: number): void {
  const rim = Math.round(RIM * Math.max(1, soft / SOFT));
  const across = w + room.left + room.right, at = Uint32Array.from({ length: w * h }, (_, i) => ((i / w | 0) + room.top) * across + i % w + room.left), most = RING + 3;
  const inner = depthIn(Float32Array.from(at, (i) => (shape[i]! >= 0.5 ? 1 : 0)), w, h, most), outer = depthIn(Float32Array.from(at, (i) => (shape[i]! < 0.5 ? 1 : 0)), w, h, 60);
  const clean = spreadKnown(logs, Float32Array.from(outer, (d) => (d > rim && d < 60 ? 1 : 0)), w, h), depth = Int16Array.from(inner, (d, i) => (d ? d + rim : rim + 1 - outer[i]!));
  const all = logs.map((plane, c) => {
    const left: number[][] = Array.from({ length: rim + most }, () => []);
    depth.forEach((d, i) => { if (d >= 0) left[d]?.push(clean[c]![i]! - plane[i]! - gain[c]![at[i]!]!); });
    return left.filter((list) => list.length > 30).map((list) => list.sort((p, q) => p - q)[list.length >> 1]!);
  });
  if (all.some((rings) => rings.length <= rim + 2)) return;
  const last = Math.min(all[0]!.length - 1, rim + RING), core = all.map((rings) => rings[last]!), sides = agreed(logs, clean, gain, depth, at, w, last, rim), keep = core.map((v, c) => (v < 0 ? Math.min(0, Math.max(v, sides[c]!)) : Math.max(0, Math.min(v, sides[c]!))));
  // What is left in the middle was read off a rim that is darker than the middle, and is a pale trace if it stays; unless a fold runs through, and nobody knows what lay there. Never more than was read.
  all.forEach((rings, c) => depth.forEach((d, i) => { if (d >= 0) gain[c]![at[i]!]! += rings[Math.min(d, last)]! - (d > rim ? core[c]! - keep[c]! : 0); }));
  followRim(logs, clean, gain, depth, at, w, h, rim);
}

/**
 * No outline follows a real rim to the very cell, and on a smooth wall the difference stands out like a raised line. What is
 * left along the rim is given back cell by cell, as far as it is more than the stuff beside it varies by itself: nearly all of
 * it on a wall or on fine linen, nothing in a knit, a rug or a fold, where nobody sees it.
 */
const COARSE = 0.11, /** More than about so many stops is no trace of a stain. */ PRINT = 0.4;
function followRim(logs: readonly Float32Array[], clean: readonly Float32Array[], gain: readonly Float32Array[], depth: Int16Array, at: Uint32Array, w: number, h: number, rim: number): void {
  const end = 4 * rim;
  logs.forEach((plane, c) => {
    // How the stuff itself varies, folds included, without the stain in it.
    const near = boxBlurPlane(plane.map((v, i) => (depth[i]! >= 0 ? clean[c]![i]! : v)), w, h, 1, 1, true), wide = boxBlurPlane(near, w, h, 16, 2);
    let own = 0, n = 0;
    depth.forEach((d, i) => { if (d < -rim && d > -40) { own += (near[i]! - wide[i]!) ** 2; n += 1; } });
    if (!n) return;
    const smooth = Math.min(1, (COARSE - Math.sqrt(own / n)) / (COARSE / 2));
    if (smooth <= 0) return;
    // Close to the rim cell by cell, farther in only what is pale or dark as a whole. What is much darker is drawn or written there and stays.
    const rest = plane.map((v, i) => (depth[i]! >= 0 ? clean[c]![i]! - v - gain[c]![at[i]!]! : 0)), broad = boxBlurPlane(rest, w, h, 6, 2), left = boxBlurPlane(rest, w, h, 1, 1, true);
    const back = (v: number) => v * v * v / (v * v + 9 * own / n + 1e-6) * smooth * Math.exp(-((v / PRINT) ** 2));
    depth.forEach((d, i) => { if (d >= 0) { const near = Math.max(0, Math.min(1, (d + 1) / 3, (end - d) / 8)), far = d < end - 8 ? 0 : 1 - near; gain[c]![at[i]!]! += near * back(left[i]!) + far * back(broad[i]!); } });
  });
}

/** How much of what is still left in the middle of a stain is the stain's: what eight sides of it say alike, for its light and for its color apart, since a fold changes the light only. */
function agreed(logs: readonly Float32Array[], clean: readonly Float32Array[], gain: readonly Float32Array[], depth: Int16Array, at: Uint32Array, w: number, last: number, rim: number): readonly number[] {
  let n = 0, mx = 0, my = 0;
  depth.forEach((d, i) => { if (d > rim) { n += 1; mx += i % w; my += i / w | 0; } });
  const sides = Array.from({ length: 8 }, () => [[], [], []] as [number[], number[], number[]]);
  depth.forEach((d, i) => { if (d > rim && d >= last * 0.6) sides[Math.floor((Math.atan2((i / w | 0) - my / n, i % w - mx / n) / Math.PI + 1) * 4) % 8]!.forEach((list, c) => list.push(clean[c]![i]! - logs[c]![i]! - gain[c]![at[i]!]!)); });
  const told = sides.filter(([one]) => one.length > 12).map((lists) => lists.map(middleOfList)), light = told.map((v) => (v[0]! + v[1]! + v[2]!) / 3);
  const sure = (list: readonly number[]): number => { const mean = list.reduce((a, b) => a + b, 0) / Math.max(1, list.length), off = list.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, list.length); return mean * mean * mean / (mean * mean + off + 1e-6); };
  return told.length < 4 ? [0, 0, 0] : [0, 1, 2].map((c) => sure(light) + sure(told.map((v, k) => v[c]! - light[k]!)));
}

/** Downsamples opaque pixels of `rect` onto a `w × h` grid through `lut`, optionally overlaying `patch` pixels. */
export function sampleGrid(
  photo: HandPhoto,
  rect: HandRect,
  w: number,
  h: number,
  each: number,
  lut: Float32Array,
  skip?: (x: number, y: number) => boolean,
  patch?: HandPatch | null,
): { readonly planes: readonly [Float32Array, Float32Array, Float32Array]; readonly cnt: Float32Array } {
  const size = w * h, p0 = new Float32Array(size), p1 = new Float32Array(size), p2 = new Float32Array(size), cnt = new Float32Array(size);
  const invKx = 1 / (rect.w / w), invKy = 1 / (rect.h / h), src = photo.data, pw = photo.width, pr = patch?.rect, pd = patch?.data;
  for (let y = 0; y < rect.h; y += each) {
    const py = y + rect.y, gy = Math.min(h - 1, (y * invKy) | 0) * w, srcRow = py * pw + rect.x;
    for (let x = 0; x < rect.w; x += each) {
      const px = x + rect.x, p = (srcRow + x) * 4;
      if (src[p + 3]! === 0 || skip?.(px, py)) continue;
      const q = pr && px >= pr.x && py >= pr.y && px < pr.x + pr.w && py < pr.y + pr.h ? ((py - pr.y) * pr.w + px - pr.x) * 4 : -1;
      const d = q >= 0 && pd![q + 3]! ? pd! : src, o = d === pd ? q : p;
      const g = gy + Math.min(w - 1, (x * invKx) | 0);
      p0[g]! += lut[d[o]!]!; p1[g]! += lut[d[o + 1]!]!; p2[g]! += lut[d[o + 2]!]!;
      cnt[g]! += 1;
    }
  }
  for (let i = 0; i < size; i += 1) { const n = cnt[i]!; if (n > 0) { p0[i]! /= n; p1[i]! /= n; p2[i]! /= n; } }
  return { planes: [p0, p1, p2], cnt };
}

/** Scanline-fills a closed polygon into a `w × h` coarse grid covering `rect`. */
export function fillPolygonGrid(mask: Uint8Array | Float32Array, w: number, h: number, rect: HandRect, points: readonly HandPoint[]): void {
  const nPts = points.length;
  if (nPts < 3) return;
  const invKx = 1 / (rect.w / w), ky = rect.h / h, cuts: number[] = [];
  for (let y = 0; y < h; y += 1) {
    const cy = rect.y + (y + 0.5) * ky;
    cuts.length = 0;
    for (let k = 0; k < nPts; k += 1) {
      const a = points[k]!, b = points[k + 1] ?? points[0]!;
      if ((a.y <= cy) !== (b.y <= cy)) cuts.push(a.x + (b.x - a.x) * (cy - a.y) / (b.y - a.y));
    }
    if (cuts.length < 2) continue;
    cuts.sort((a, b) => a - b);
    const row = y * w;
    for (let c = 0; c + 1 < cuts.length; c += 2) {
      const gx0 = Math.max(0, Math.ceil((cuts[c]! - rect.x) * invKx - 0.5));
      const gx1 = Math.min(w - 1, Math.floor((cuts[c + 1]! - rect.x) * invKx - 0.5));
      for (let x = gx0; x <= gx1; x += 1) mask[row + x] = 1;
    }
  }
}

/** Two-pass distance transform inside non-zero cells of `mask` (`diag = 1` Chebyshev, `1.414` chamfer). */
export function gridDepth(mask: ArrayLike<number>, w: number, h: number, diag = 1, cap = 60): { readonly dist: Float32Array; readonly max: number } {
  const dist = Float32Array.from(mask, (v) => (v ? cap : 0));
  let max = 0;
  for (const dir of [-1, 1]) for (let y = dir < 0 ? 0 : h - 1; y >= 0 && y < h; y -= dir) for (let x = dir < 0 ? 0 : w - 1; x >= 0 && x < w; x -= dir) {
    const i = y * w + x;
    let d = dist[i]!;
    if (!d) continue;
    if (x + dir >= 0 && x + dir < w) d = Math.min(d, dist[i + dir]! + 1);
    if (y + dir >= 0 && y + dir < h) for (let dx = -1; dx <= 1; dx += 1) if (x + dx >= 0 && x + dx < w) d = Math.min(d, dist[i + dir * w + dx]! + (dx ? diag : 1));
    dist[i] = d;
    if (dir > 0 && d > max) max = d;
  }
  return { dist, max };
}

/** Null when the strokes do not lie on anything darker (or, with `bright`, lighter) than the same stuff beside them. */
export function matchLight(photo: HandPhoto, strokes: readonly RoughStroke[], options: MatchLightOptions = {}): MatchedLight | null {
  const all = strokes.flatMap(s => s.points.map(p => ({ ...p, r: s.width / 2 }))), sign = options.bright ? -1 : 1;
  if (all.length === 0) return null;
  const widest = Math.max(...all.map(p => p.r)), span = (axis: 'x' | 'y') => Math.max(...all.map(p => p[axis])) - Math.min(...all.map(p => p[axis]));
  const touchesBorder = all.some(p => p.x - p.r <= 2 || p.y - p.r <= 2 || p.x + p.r >= photo.width - 2 || p.y + p.r >= photo.height - 2);
  const margin = Math.max(touchesBorder ? 96 : 24, widest * (touchesBorder ? 2.5 : 0.9), Math.max(span('x'), span('y')) * (touchesBorder ? 0.25 : BESIDE));
  const x0 = Math.max(0, Math.floor(Math.min(...all.map(p => p.x - p.r)) - margin)), y0 = Math.max(0, Math.floor(Math.min(...all.map(p => p.y - p.r)) - margin));
  const x1 = Math.min(photo.width, Math.ceil(Math.max(...all.map(p => p.x + p.r)) + margin)), y1 = Math.min(photo.height, Math.ceil(Math.max(...all.map(p => p.y + p.r)) + margin));
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (rect.w < 8 || rect.h < 8) return null;
  const cell = Math.max(1, Math.max(rect.w, rect.h) / (options.grid ?? 384)), w = Math.max(4, Math.round(rect.w / cell)), h = Math.max(4, Math.round(rect.h / cell)), size = w * h;
  const kx = rect.w / w, ky = rect.h / h, invKx = 1 / kx, invKy = 1 / ky;

  // Mean linear color of every grid cell: the grain of cloth or skin averages out.
  const { planes: [l0, l1, l2], cnt: cells } = sampleGrid(photo, rect, w, h, Math.max(1, Math.floor(cell / 4)), LINEAR);
  const hasGap = cells.some((n) => n === 0);
  const rawLogs = [l0, l1, l2].map(plane => plane.map((v, i) => (cells[i]! > 0 ? sign * Math.log2(Math.max(0.002, v)) : 0)));
  const filledLogs = hasGap ? spreadKnown(rawLogs, Float32Array.from(cells, (n) => (n > 0 ? 1 : 0)), w, h) : rawLogs;
  const logs = filledLogs.map(plane => boxBlurPlane(plane, w, h, 1, 1, true));

  // Rasterize each stroke's `v >= 0.5` region directly onto the coarse mask: scanline fill for areas, bbox-culled capsules for lines.
  const mask = new Uint8Array(size);
  for (const { points, width, area } of strokes) {
    const nPts = points.length;
    if (nPts === 0) continue;
    if (area) {
      fillPolygonGrid(mask, w, h, rect, points);
    } else {
      const r = Math.max(1, width / 2), reach = r * 0.75, reach2 = reach * reach;
      for (let k = 0; k < nPts; k += 1) {
        const a = points[k]!, b = points[k + 1] ?? a;
        const dx = b.x - a.x, dy = b.y - a.y, long = dx * dx + dy * dy, invLong = long > 0 ? 1 / long : 0;
        const gx0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - rect.x) * invKx));
        const gx1 = Math.min(w - 1, Math.ceil((Math.max(a.x, b.x) + reach - rect.x) * invKx));
        const gy0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - reach - rect.y) * invKy));
        const gy1 = Math.min(h - 1, Math.ceil((Math.max(a.y, b.y) + reach - rect.y) * invKy));
        for (let y = gy0; y <= gy1; y += 1) {
          const cy = rect.y + (y + 0.5) * ky - a.y, row = y * w;
          for (let x = gx0; x <= gx1; x += 1) {
            if (mask[row + x]) continue;
            const cx = rect.x + (x + 0.5) * kx - a.x;
            let t = invLong > 0 ? (cx * dx + cy * dy) * invLong : 0;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            const ex = cx - dx * t, ey = cy - dy * t;
            if (ex * ex + ey * ey <= reach2) mask[row + x] = 1;
          }
        }
      }
    }
  }
  // Exact 2-pass Chebyshev erosion depth (clamped to 60), equivalent to repeating 3x3 border-clamped erosion until empty.
  const { max: deep } = gridDepth(mask, w, h, 1, 60);
  // Twice: far and wide on a coarse grid, then close by on the fine one.
  const cw = Math.ceil(w / 2), ch = Math.ceil(h / 2), half = (from: ArrayLike<number>) => { const to = new Float32Array(cw * ch), n = new Float32Array(cw * ch); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y >> 1) * cw + (x >> 1); to[i]! += from[y * w + x]!; n[i]! += 1; } return to.map((v, i) => v / n[i]!); };
  const beyond = (px: number, one: number) => Math.min(FARTHEST_OUT, Math.ceil(px / one / 2)), out = { left: beyond(rect.x, kx), top: beyond(rect.y, ky), right: beyond(photo.width - x1, kx), bottom: beyond(photo.height - y1, ky) };
  const wide = shadowRim({ w: cw, h: ch, planes: logs.map(half) }, Uint8Array.from(half(mask), v => (v >= 0.5 ? 1 : 0)), Math.max(2, Math.min(Math.round(deep * 0.35), FARTHEST)), out);
  if (!wide) return null;
  // What the coarse grid said, between its cells; a sharp rim is looked at once more on the fine grid.
  const { room } = wide, wideW = cw + room.left + room.right, wideH = ch + room.top + room.bottom, twice = { left: room.left * 2, top: room.top * 2, right: room.right * 2, bottom: room.bottom * 2 };
  const between = (cx: number, cy: number) => {
    const x = Math.max(0, (cx + 0.5) / 2 - 0.5 + room.left), y = Math.max(0, (cy + 0.5) / 2 - 0.5 + room.top), x0 = Math.min(wideW - 1, x | 0), y0 = Math.min(wideH - 1, y | 0), x1 = Math.min(wideW - 1, x0 + 1), y1 = Math.min(wideH - 1, y0 + 1), tx = x - x0, ty = y - y0, g = wide.shape;
    return (g[y0 * wideW + x0]! * (1 - tx) + g[y0 * wideW + x1]! * tx) * (1 - ty) + (g[y1 * wideW + x0]! * (1 - tx) + g[y1 * wideW + x1]! * tx) * ty;
  };
  const drawn = (around: Room) => { const across = w + around.left + around.right; return Float32Array.from({ length: across * (h + around.top + around.bottom) }, (_, i) => between(i % across - around.left, (i / across | 0) - around.top)); };
  const flat = drawn({ left: 0, top: 0, right: 0, bottom: 0 }), close = wide.soft > 5 ? null : shadowRim({ w, h, planes: logs }, stainUnder(logs, flat, wide.step, w, h) ?? Uint8Array.from(flat, v => (v >= 0.5 ? 1 : 0)), Math.max(2, Math.min(6, Math.round(deep * 0.35))), twice, wide.told);
  const around = close?.room ?? twice, shape = close?.shape ?? drawn(twice), from = { x: rect.x - around.left * kx, y: rect.y - around.top * ky }, gridWidth = w + around.left + around.right, gridHeight = h + around.top + around.bottom;
  const gain = wide.step.map(s => shape.map(v => (v < 0.003 ? 0 : missing(v, s))));
  if (close && close.soft <= 5) evenByDepth(logs, gain, shape, around, w, h, close.soft);
  const left = Math.max(0, Math.floor(from.x)), top = Math.max(0, Math.floor(from.y));
  return {
    rect: { x: left, y: top, w: Math.min(photo.width, Math.ceil(from.x + gridWidth * kx)) - left, h: Math.min(photo.height, Math.ceil(from.y + gridHeight * ky)) - top }, from, cell: { x: kx, y: ky }, gridWidth, gridHeight, sign,
    gain: gain as unknown as [Float32Array, Float32Array, Float32Array], step: [wide.step[0] * sign, wide.step[1] * sign, wide.step[2] * sign],
  };
}
