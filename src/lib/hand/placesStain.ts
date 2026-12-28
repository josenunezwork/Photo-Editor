import type { HandLightFrom } from './contract';
import { LINEAR, middleOfList } from './patch';
import { boxBlurPlane } from './shape';
import { findStainEdge } from './stainEdge';
import type { HandPhoto, HandPoint } from './snapPath';

/** A place that something in the photo could be meant by: its outline, or the line it runs along, and how plainly it is there. */
export interface OfferedPlace { readonly outline: readonly HandPoint[]; readonly soft: number; readonly score: number; /** Stops of light that a face lacks. */ readonly stops?: number; /** Whether a thing at this foot already has a cast shadow on the ground. */ readonly hasShadow?: boolean; /** Where the light comes from, read from the thing's shadow or shaded side. */ readonly lightFrom?: HandLightFrom }

/** Running sums, so that the mean over any square costs four reads. */
export function sumsOf(plane: Float32Array, w: number, h: number): Float64Array {
  const s = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) { let row = 0; for (let x = 0; x < w; x += 1) { row += plane[y * w + x]!; s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1]! + row; } }
  return s;
}
/** Sum over the square of half width `r` around a place, and how many cells of it lie in the photo. */
export function squareSum(s: Float64Array, w: number, h: number, x: number, y: number, r: number): readonly [number, number] {
  const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1), k = w + 1;
  return [s[y1 * k + x1]! - s[y0 * k + x1]! - s[y1 * k + x0]! + s[y0 * k + x0]!, (x1 - x0) * (y1 - y0)];
}

/** The rim of a patch of cells as a line, walked once around, and at most `count` points of it. */
export function rimOf(inside: (x: number, y: number) => boolean, x0: number, y0: number, count: number): HandPoint[] {
  // From the topmost cell, along the corners between inside and outside, the patch always on the right.
  const line: HandPoint[] = [];
  let x = x0, y = y0, dx = 1, dy = 0;
  do {
    line.push({ x, y }); x += dx; y += dy;
    const ahead = (sx: number, sy: number) => inside(x + (dx + sx - 1) / 2 + (dy ? 0 : 0), y + (dy + sy - 1) / 2);
    const right = ahead(-dy, dx), left = ahead(dy, -dx);
    if (left) [dx, dy] = [dy, -dx]; else if (!right) [dx, dy] = [-dy, dx];
  } while ((x !== x0 || y !== y0) && line.length < 20_000);
  const n = line.length, reach = Math.max(1, Math.round(n / count / 2)), points = Math.min(n, count);
  return Array.from({ length: points }, (_, i) => { const at = Math.floor(i * n / points); let sx = 0, sy = 0; for (let k = -reach; k <= reach; k += 1) { const q = line[(at + k + n) % n]!; sx += q.x; sy += q.y; } return { x: sx / (2 * reach + 1), y: sy / (2 * reach + 1) }; });
}

/** Whether a closed line runs around a point. */
function holds(line: readonly HandPoint[], { x, y }: HandPoint): boolean {
  let inside = false;
  line.forEach((a, i) => { const b = line[(i + 1) % line.length]!; if (a.y > y !== b.y > y && x < a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)) inside = !inside; });
  return inside;
}

/** 1 deep inside the patch, 2 in a ring close around it, 0 elsewhere. */
function fadeRing(region: Uint8Array, w: number, h: number, near: number, far: number): Uint8Array {
  const sums = sumsOf(Float32Array.from(region), w, h), out = new Uint8Array(w * h), side = (r: number) => (2 * r + 1) ** 2;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const [a, n] = squareSum(sums, w, h, x, y, near); out[y * w + x] = a === n ? 1 : a === 0 && squareSum(sums, w, h, x, y, far)[0] > side(far) * 0.02 ? 2 : 0; }
  return out;
}

const LOG = LINEAR.map((v) => Math.log(v + 0.006));
/** Seeds that are looked at closely, and the least shift of hue that is a stain. */
const LOOKS = 40, SEEDS = 120, FAINT = 0.07;
/** So many places are followed to their very rim, and so far out, in the measure of the rim found first. */
const FOLLOWED = 9, WIDER = 1.45;

/**
 * Stains: the same weave in another hue. A fold, a sleeve and a shadow change the light and leave the hue; a stain changes
 * both, by about the same step all the way around, and ends in a closed rim. With `at`, only the one that a person points
 * at is looked for; `photo` is then a piece of the picture whose longer side is `long`.
 */
export function findStains(photo: HandPhoto, at?: HandPoint, long = Math.max(photo.width, photo.height)): OfferedPlace[] {
  const { width: w, height: h, data } = photo, n = w * h;
  const log = (c: number) => { const out = new Float32Array(n); for (let i = 0; i < n; i += 1) out[i] = LOG[data[i * 4 + c]!]!; return out; }, calm = (c: number) => boxBlurPlane(log(c), w, h, 3, 2, true);
  const [r, g, b] = [calm(0), calm(1), calm(2)], hues = [r.map((v, i) => v - g[i]!), b.map((v, i) => v - g[i]!)], light = g;
  const sums = hues.map((p) => sumsOf(p, w, h)), squares = hues.map((p) => sumsOf(p.map((v) => v * v), w, h)), bright = sumsOf(light, w, h), seeds: { x: number; y: number; r: number; score: number; own: number[]; around: number[]; rough: number }[] = [];
  for (const share of [0.018, 0.027, 0.04, 0.058]) {
    const r0 = Math.round(share * long), step = Math.max(2, Math.round(r0 / 4)), inner = Math.round(r0 * 0.5), from = Math.round(r0 * 1.35), to = Math.round(r0 * 1.8);
    for (let y = at ? Math.floor(at.y) : Math.round(r0 * 0.6); y < h - (at ? 0 : r0 * 0.4); y += at ? h : step) for (let x = at ? Math.floor(at.x) : Math.round(r0 * 0.6); x < w - (at ? 0 : r0 * 0.6); x += at ? w : step) {
      const [li, ln] = squareSum(bright, w, h, x, y, inner), [lo, lm] = squareSum(bright, w, h, x, y, to), [lx, lk] = squareSum(bright, w, h, x, y, from);
      if ((lo - lx) / (lm - lk) - li / ln < 0.2 && !at) continue;
      const own: number[] = [], around: number[] = [];
      let rough = 0;
      for (let c = 0; c < 2; c += 1) {
        const [a, na] = squareSum(sums[c]!, w, h, x, y, inner), [q, nq] = squareSum(sums[c]!, w, h, x, y, to), [d, nd] = squareSum(sums[c]!, w, h, x, y, from), [a2] = squareSum(squares[c]!, w, h, x, y, inner), [q2] = squareSum(squares[c]!, w, h, x, y, to), [d2] = squareSum(squares[c]!, w, h, x, y, from), mean = (q - d) / (nq - nd);
        own.push(a / na); around.push(mean); rough += Math.max(0, (q2 - d2) / (nq - nd) - mean * mean) + Math.max(0, a2 / na - (a / na) ** 2);
      }
      const size = Math.hypot(own[0]! - around[0]!, own[1]! - around[1]!);
      if (size > FAINT || at) seeds.push({ x, y, r: r0, own, around, rough: Math.sqrt(rough), score: size / (0.06 + Math.sqrt(rough)) });
    }
  }
  seeds.sort((p, q) => q.score - p.score);
  const starts: typeof seeds = [], taken = new Uint8Array(n), found: OfferedPlace[] = [];
  for (const s of seeds) { if (starts.length >= SEEDS) break; if (at || starts.every((o) => Math.hypot(o.x - s.x, o.y - s.y) > 0.5 * Math.max(o.r, s.r))) starts.push(s); }
  const planes = { width: w, height: h, planes: [hues[0]!.map((v) => 3 * v), hues[1]!.map((v) => 3 * v), light.map((v) => 0.25 * v)] as [Float32Array, Float32Array, Float32Array] }, gap = Math.max(4, long * 0.006);
  const fine = log(1).map((v, i) => Math.abs(v - light[i]!)), weave = sumsOf(fine, w, h);
  /** Rates a rim by itself, however it was found: one step of hue all the way around, darker inside, and the same weave on both sides. */
  const add = (rim: readonly HandPoint[]): void => {
    const steps: number[][] = [];
    let darker = 0, inner = 0, outer = 0;
    rim.forEach((p, i) => {
      const a = rim[(i + rim.length - 1) % rim.length]!, c = rim[(i + 1) % rim.length]!, l = Math.hypot(c.x - a.x, c.y - a.y) || 1, nx = (c.y - a.y) / l, ny = -(c.x - a.x) / l;
      const at = (d: number) => { const x = Math.floor(p.x + nx * d), y = Math.floor(p.y + ny * d); return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x; }, out = at(gap * 1.4), inn = at(-gap * 1.4), far = at(gap * 2.2), deep = at(-gap * 2.2);
      if (out < 0 || inn < 0 || far < 0 || deep < 0) return;
      steps.push([hues[0]![inn]! - hues[0]![out]!, hues[1]![inn]! - hues[1]![out]!]);
      if (light[out]! - light[inn]! > 0.08) darker += 1;
      const r = Math.round(gap); inner += squareSum(weave, w, h, deep % w, Math.floor(deep / w), r)[0]; outer += squareSum(weave, w, h, far % w, Math.floor(far / w), r)[0];
    });
    if (steps.length < 12) return;
    const mid = [0, 1].map((c) => middleOfList(steps.map((v) => v[c]!))), size = Math.hypot(...mid), apart = steps.map((v) => Math.hypot(v[0]! - mid[0]!, v[1]! - mid[1]!)), clear = apart.filter((v) => v < 0.5 * size).length / steps.length, spread = middleOfList(apart), same = Math.exp(-Math.abs(Math.log((inner + 0.01) / (outer + 0.01))));
    let area = 0, about = 0;
    rim.forEach((p, i) => { const q = rim[(i + 1) % rim.length]!; area += p.x * q.y - q.x * p.y; about += Math.hypot(q.x - p.x, q.y - p.y); });
    // Coffee, wine, mud, blood and rust all swallow blue first; a stain is no thin streak and no speck.
    const round = Math.min(1, 2 * Math.PI * Math.abs(area) / about / about * 1.4), warm = 1 / (1 + Math.exp(-(mid[0]! - mid[1]! - 0.1) / 0.04)), large = Math.min(1, Math.abs(area) / 2 / (0.022 * long) ** 2);
    const score = clear * clear * (darker / steps.length) * same * round * warm * large * Math.min(size, 0.3) * Math.exp(-((Math.max(0, size - 0.35) / 0.25) ** 2)) / (0.05 + spread); found.push({ outline: rim, soft: gap, score });
  };
  let looks = 0;
  for (const s of starts) {
    if (taken[s.y * w + s.x] && !at) continue;
    const box = Math.round(s.r * 3), x0 = Math.max(0, s.x - box), x1 = Math.min(w - 1, s.x + box), y0 = Math.max(0, s.y - box), y1 = Math.min(h - 1, s.y + box), bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    let region = new Uint8Array(bw * bh), leak = false, count = 0, { own, around } = s, vx = 0, vy = 0, strong = 0, share = (_i: number): number => 0;
    // First by the hue around the seed, then once more by what this found: its own middle and the ring close around it.
    for (let round = 0; round < 3 && !leak; round += 1) {
      if (round) {
        const ring = fadeRing(region, bw, bh, Math.max(3, Math.round(s.r * 0.2)), Math.max(8, Math.round(s.r * 0.45))), mean = (mark: number) => { let a = 0, c = 0, m = 0; for (let k = 0; k < ring.length; k += 1) if (ring[k] === mark) { const i = (Math.floor(k / bw) + y0) * w + k % bw + x0; a += hues[0]![i]!; c += hues[1]![i]!; m += 1; } return m ? [a / m, c / m] : null; }, q = mean(1), o = mean(2);
        if (!q || !o) break;
        own = q; around = o;
      }
      const [ax, ay] = around as [number, number];
      vx = own[0]! - ax; vy = own[1]! - ay; strong = vx * vx + vy * vy; region = new Uint8Array(bw * bh); count = 0;
      if (strong < 0.008) { leak = true; break; }
      const [wx, wy, all] = [vx, vy, strong];
      share = (i) => ((hues[0]![i]! - ax) * wx + (hues[1]![i]! - ay) * wy) / all;
      const list = [(s.y - y0) * bw + s.x - x0];
      region[list[0]!] = 1;
      for (let k = list.pop(); k !== undefined && !leak; k = list.pop()) {
        const x = k % bw, y = (k - x) / bw; count += 1;
        if ((x === 0 && x0 > 0) || (y === 0 && y0 > 0) || (x === bw - 1 && x1 < w - 1) || (y === bh - 1 && y1 < h - 1)) leak = true;
        for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) if (u >= 0 && v >= 0 && u < bw && v < bh && !region[v * bw + u] && share((v + y0) * w + u + x0) > 0.5) { region[v * bw + u] = 1; list.push(v * bw + u); }
      }
    }
    if (leak && looks < LOOKS) {
      looks += 1;
      const edge = findStainEdge(planes, { x: s.x + 0.5, y: s.y + 0.5 }, 2.4 * s.r);
      if (edge) add(edge.outline);
    }
    if (leak || count < s.r * s.r * 0.6) continue;
    const top = region.indexOf(1), rim = rimOf((x, y) => x >= 0 && y >= 0 && x < bw && y < bh && region[y * bw + x] === 1, top % bw, Math.floor(top / bw), 40).map((p) => ({ x: p.x + x0, y: p.y + y0 }));
    for (let k = 0; k < region.length; k += 1) if (region[k]) taken[(Math.floor(k / bw) + y0) * w + k % bw + x0] = 1;
    add(rim);
  }
  found.sort((p, q) => q.score - p.score);
  if (at) found.splice(0, found.length, ...found.filter(({ outline }) => holds(outline, at)).slice(0, 1));
  const kept: { place: OfferedPlace; x: number; y: number; r: number }[] = [];
  for (const place of found) {
    const m = place.outline.length, x = place.outline.reduce((q, p) => q + p.x, 0) / m, y = place.outline.reduce((q, p) => q + p.y, 0) / m, r = place.outline.reduce((q, p) => q + Math.hypot(p.x - x, p.y - y), 0) / m;
    if (kept.every((o) => Math.hypot(o.x - x, o.y - y) > 0.6 * Math.max(o.r, r))) kept.push({ place, x, y, r });
  }
  return kept.slice(0, FOLLOWED).map(({ place, x, y }) => ({ ...place, outline: follow(place.outline, x, y) }));

  /** A smooth rim cuts off the tips of a stain: in each direction it goes on as long as the hue is nearer to the stain's than to what lies around it, if that ends close by. */
  function follow(rim: readonly HandPoint[], mx: number, my: number): readonly HandPoint[] {
    const turns = 72, far = new Float32Array(turns), way = (px: number, py: number) => Math.floor((Math.atan2(py, px) / 2 / Math.PI + 1) * turns + 0.5) % turns;
    for (let i = 0; i < rim.length; i += 1) for (let k = 0, a = rim[i]!, b = rim[(i + 1) % rim.length]!; k < 8; k += 1) { const px = a.x + (b.x - a.x) * k / 8 - mx, py = a.y + (b.y - a.y) * k / 8 - my, t = way(px, py); far[t] = Math.max(far[t]!, Math.hypot(px, py)); }
    for (let t = 0; t < 2 * turns; t += 1) far[t % turns] ||= far[(t + turns - 1) % turns]!;
    const cell = (t: number, r: number) => { const x = Math.floor(mx + r * Math.cos(t / turns * 2 * Math.PI)), y = Math.floor(my + r * Math.sin(t / turns * 2 * Math.PI)); return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x; };
    const mean = (from: number, to: number) => { let a = 0, b = 0, m = 0; for (let t = 0; t < turns; t += 1) for (let k = from; k < to; k += 0.04) { const i = cell(t, k * far[t]!); if (i >= 0) { a += hues[0]![i]!; b += hues[1]![i]!; m += 1; } } return [a / Math.max(1, m), b / Math.max(1, m)] as const; };
    const [ox, oy] = mean(1.25, WIDER), [ix, iy] = mean(0.2, 0.8), vx = ix - ox, vy = iy - oy, all = vx * vx + vy * vy;
    return Array.from({ length: turns }, (_, t) => {
      let r = far[t]!;
      for (let i = cell(t, r); r < WIDER * far[t]! && i >= 0 && ((hues[0]![i]! - ox) * vx + (hues[1]![i]! - oy) * vy) / all > 0.4; i = cell(t, r)) r += 1;
      if (r >= WIDER * far[t]!) r = far[t]!;
      return { x: mx + r * Math.cos(t / turns * 2 * Math.PI), y: my + r * Math.sin(t / turns * 2 * Math.PI) };
    });
  }
}
