import type { LayoutTransform } from '@/lib/marketplace/layout';
import type { DecodedSource } from '../marketplaceBatch/decode';
import type { PlainSweepAnalysis } from './consistency';
import { fadeOf, type PaintArea } from './consistencyPaint';

/** Longest side of the grid the backdrop is judged on; keeps the cost flat for large photos. */
const JUDGE_SIDE = 800;
/** A backdrop level this much darker than its smooth surface, in linear light, is a shadow when a product stands by it. */
const SHADOW_DEPTH = 0.09, SHADOW_FOOT = 0.03, SHADOW_RISE = 0.025;
/** A darker area no shadow explains, deeper than uneven light makes: left for the hold check, not cleared. */
const UNEXPLAINED = 0.22;
const PRODUCT_TINT = 0.06, PRODUCT_LIGHT = 1.06, PLAIN_TINT = 0.02, PLAIN_LIGHT = 1.12;
/** A whole area averages its noise away, so a smaller tint than one cell's already marks it as product. */
const PATCH_TINT = 0.04;

export interface BackdropMend {
  /** The three-band analysis matte with the mended areas read as backdrop or shadow. */
  readonly analysisAlpha: Uint8Array;
  /** The product mask without the mended areas, or null when no mended pixel had been taken for the product. */
  readonly rawSubject: Uint8Array | null;
  readonly patches: number;
  readonly pixels: number;
  readonly draft: MendDraft;
}

export type PaintSweep = (sweep: PlainSweepAnalysis, out: Uint8Array, area?: PaintArea) => number;
/** The second sweep and its painting, kept so that planning the frame again does not repeat them. */
export interface MendDraft { readonly mended: PlainSweepAnalysis; readonly after: Uint8Array }

const toLinear = Float64Array.from({ length: 256 }, (_, v) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});
const linearOf = (v: number): number => {
  const c = Math.max(0, Math.min(254.999, v)), i = Math.floor(c);
  return toLinear[i]! + (toLinear[i + 1]! - toLinear[i]!) * (c - i);
};

/** Chamfer distance (3 per pixel, capped at 15) to the nearest set pixel. */
export function chamferDistance(mask: Uint8Array, width: number, height: number, cap = 15): Uint8Array {
  const n = width * height, dist = new Uint8Array(n);
  for (let i = 0; i < n; i++) dist[i] = mask[i] ? 0 : cap;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    let best = dist[i]!;
    if (!best) continue;
    if (x > 0) best = Math.min(best, dist[i - 1]! + 3);
    if (y > 0) {
      best = Math.min(best, dist[i - width]! + 3);
      if (x > 0) best = Math.min(best, dist[i - width - 1]! + 4);
      if (x < width - 1) best = Math.min(best, dist[i - width + 1]! + 4);
    }
    dist[i] = best;
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    let best = dist[i]!;
    if (!best) continue;
    if (x < width - 1) best = Math.min(best, dist[i + 1]! + 3);
    if (y < height - 1) {
      best = Math.min(best, dist[i + width]! + 3);
      if (x < width - 1) best = Math.min(best, dist[i + width + 1]! + 4);
      if (x > 0) best = Math.min(best, dist[i + width - 1]! + 4);
    }
    dist[i] = best;
  }
  return dist;
}

/** Separable box mean, in place; outside the grid counts as zero. */
function boxBlur(values: Float64Array, w: number, h: number, radius: number, passes: number): Float64Array {
  const size = 2 * radius + 1, row = new Float64Array(w + 1), columns = new Float64Array((h + 1) * w);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const start = y * w;
      for (let x = 0; x < w; x++) row[x + 1] = row[x]! + values[start + x]!;
      for (let x = 0; x < w; x++) values[start + x] = (row[x + radius + 1 < w ? x + radius + 1 : w]! - row[x > radius ? x - radius : 0]!) / size;
    }
    // Column sums are kept row by row, so memory is read in order.
    for (let j = 0; j < w * h; j++) columns[j + w] = columns[j]! + values[j]!;
    for (let y = 0; y < h; y++) {
      const start = y * w, below = (y + radius + 1 < h ? y + radius + 1 : h) * w, above = (y > radius ? y - radius : 0) * w;
      for (let x = 0; x < w; x++) values[start + x] = (columns[below + x]! - columns[above + x]!) / size;
    }
  }
  return values;
}

/** Local means of `value` over cells of positive weight; `blurred` is that weight after the same blur. */
function weightedMean(value: (j: number) => number, weight: ArrayLike<number>, blurred: Float64Array, w: number, h: number, radius: number): Float64Array {
  const out = new Float64Array(w * h);
  for (let j = 0; j < out.length; j++) if (weight[j]) out[j] = value(j);
  boxBlur(out, w, h, radius, 2);
  for (let j = 0; j < out.length; j++) out[j] = blurred[j]! > 1e-9 ? out[j]! / blurred[j]! : 0;
  return out;
}

/** Fewer strongly contrasting pixels than this, apart from the product, are dust; more are lettering or a small part. */
export const DETACHED_PART_PIXELS = 40;
const DETACHED_CONTRAST = 64;

/** Bounds of small parts, which the subject box leaves out, that `transform` would push off the canvas. */
export function detachedPartsBeyond(source: DecodedSource, sweep: PlainSweepAnalysis, transform: LayoutTransform): { x: number; y: number; width: number; height: number } | null {
  const { rawSubject, closedSubject, borderRgb } = sweep;
  if (!rawSubject || !closedSubject) return null;
  const { width, height, rgba } = source, { scale, translateX, translateY, canvas } = transform;
  let count = 0, x0 = width, x1 = -1, y0 = height, y1 = -1;
  for (let y = 0; y < height; y++) {
    const outsideY = y * scale + translateY < 0 || (y + 1) * scale + translateY > canvas.height;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!rawSubject[i] || closedSubject[i]) continue;
      if (!outsideY && x * scale + translateX >= 0 && (x + 1) * scale + translateX <= canvas.width) continue;
      const p = i * 4;
      if (Math.max(Math.abs(rgba[p]! - borderRgb[0]), Math.abs(rgba[p + 1]! - borderRgb[1]), Math.abs(rgba[p + 2]! - borderRgb[2])) < DETACHED_CONTRAST) continue;
      count++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  return count >= DETACHED_PART_PIXELS ? { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } : null;
}

/** Strongly contrasting pixels that a cutout matte would erase, away from the matte's own edge. */
export function erasedDetachedPixels(source: DecodedSource, alpha: Uint8Array, backdrop: readonly number[]): number {
  const { width, height, rgba } = source, n = width * height;
  const near = chamferDistance(alpha, width, height);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (near[i]! >= 12 && Math.max(Math.abs(rgba[p]! - backdrop[0]!), Math.abs(rgba[p + 1]! - backdrop[1]!), Math.abs(rgba[p + 2]! - backdrop[2]!)) >= DETACHED_CONTRAST) count++;
  }
  return count;
}

/** Plain loop: `Uint8Array.from` with a callback walks an iterator and is many times slower at this size. */
function flags(length: number, test: (j: number) => boolean | number): Uint8Array {
  const out = new Uint8Array(length);
  for (let j = 0; j < length; j++) if (test(j)) out[j] = 1;
  return out;
}

const TERMS = 10;
const terms = (u: number, v: number, out: Float64Array): void => {
  out[0] = 1; out[1] = u; out[2] = v; out[3] = u * u; out[4] = u * v; out[5] = v * v;
  out[6] = u * u * u; out[7] = u * u * v; out[8] = u * v * v; out[9] = v * v * v;
};

function solve(a: Float64Array, b: Float64Array): Float64Array | null {
  const n = TERMS, m = a.slice(), r = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(m[i * n + c]!) > Math.abs(m[p * n + c]!)) p = i;
    if (Math.abs(m[p * n + c]!) < 1e-9) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) { const t = m[c * n + k]!; m[c * n + k] = m[p * n + k]!; m[p * n + k] = t; }
      const t = r[c]!; r[c] = r[p]!; r[p] = t;
    }
    for (let i = c + 1; i < n; i++) {
      const f = m[i * n + c]! / m[c * n + c]!;
      if (!f) continue;
      for (let k = c; k < n; k++) m[i * n + k]! -= f * m[c * n + k]!;
      r[i]! -= f * r[c]!;
    }
  }
  for (let c = n - 1; c >= 0; c--) {
    for (let k = c + 1; k < n; k++) r[c]! -= m[c * n + k]! * r[k]!;
    r[c]! /= m[c * n + c]!;
  }
  return r;
}

function floodComponents(mask: Uint8Array, w: number, h: number, queue: Int32Array, visit: (cells: Int32Array, count: number) => void): void {
  const seen = new Uint8Array(mask.length);
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    let head = 0, tail = 0;
    queue[tail++] = s; seen[s] = 1;
    while (head < tail) {
      const i = queue[head++]!, x = i % w;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; queue[tail++] = i - 1; }
      if (x < w - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; queue[tail++] = i + 1; }
      if (i >= w && mask[i - w] && !seen[i - w]) { seen[i - w] = 1; queue[tail++] = i - w; }
      if (i < mask.length - w && mask[i + w] && !seen[i + w]) { seen[i + w] = 1; queue[tail++] = i + w; }
    }
    visit(queue, tail);
  }
}

/** The backdrop judged again on a grid of `k` × `k` source pixels a cell; every array holds one entry a cell. */
export interface JudgedBackdrop {
  readonly k: number; readonly w: number; readonly h: number; readonly clearance: number;
  readonly mean: Float64Array; readonly soft: Float64Array; readonly surface: Float64Array; readonly field: Float64Array;
  /** Steepest step to a neighbor cell, in sRGB steps. */
  readonly grade: Float64Array;
  /** Reached from the photo's border over smooth steps: bare backdrop and its soft shadows. */
  readonly backdrop: Uint8Array;
  readonly unsure: Uint8Array; readonly pocket: Uint8Array;
}

/**
 * Finds the backdrop, also where the sweep's coarse field missed it (uneven light, a horizon, a pocket between parts).
 * Growth crosses only smooth steps and never a gap narrower than the clearance, so a pale product joined to the
 * backdrop by a soft edge stays a product. A darker area that stands by the product and falls off from it stays a shadow.
 */
export function judgeBackdrop(source: DecodedSource, sweep: PlainSweepAnalysis): JudgedBackdrop | null {
  const { width, height, rgba } = source;
  const k = Math.max(1, Math.ceil(Math.max(width, height) / JUDGE_SIDE));
  const w = Math.floor(width / k), h = Math.floor(height / k), m = w * h;
  if (w < 48 || h < 48) return null;
  const mean = new Float64Array(m * 3), cleanShare = new Float64Array(m);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = y * w + x;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
      const i = (y * k + dy) * width + x * k + dx;
      mean[j * 3]! += rgba[i * 4]!; mean[j * 3 + 1]! += rgba[i * 4 + 1]!; mean[j * 3 + 2]! += rgba[i * 4 + 2]!;
      cleanShare[j]! += sweep.cleanSweep[i]!;
    }
    for (let c = 0; c < 3; c++) mean[j * 3 + c]! /= k * k;
    cleanShare[j]! /= k * k;
  }
  // Slightly blurred copy: gradients and levels read through compression noise.
  const soft = new Float64Array(m * 3), everywhere = new Uint8Array(m).fill(1), everywhereBlurred = boxBlur(new Float64Array(m).fill(1), w, h, 1, 2);
  for (let c = 0; c < 3; c++) {
    const channel = weightedMean(j => mean[j * 3 + c]!, everywhere, everywhereBlurred, w, h, 1);
    for (let j = 0; j < m; j++) soft[j * 3 + c] = channel[j]!;
  }
  const slope = (j: number, a: number, b: number): number => Math.max(Math.abs(soft[a * 3]! - soft[b * 3]!), Math.abs(soft[a * 3 + 1]! - soft[b * 3 + 1]!), Math.abs(soft[a * 3 + 2]! - soft[b * 3 + 2]!));
  const grade = new Float64Array(m), quiet: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = y * w + x;
    const gx = slope(j, j - (x > 0 ? 1 : 0), j + (x < w - 1 ? 1 : 0)) / (x > 0 && x < w - 1 ? 2 : 1);
    const gy = slope(j, j - (y > 0 ? w : 0), j + (y < h - 1 ? w : 0)) / (y > 0 && y < h - 1 ? 2 : 1);
    grade[j] = Math.max(gx, gy);
    if (cleanShare[j] === 1 && (x + y) % 5 === 0) quiet.push(grade[j]!);
  }
  if (quiet.length < 64) return null;
  quiet.sort((a, b) => a - b);
  const edgeAt = Math.max(1.6, Math.min(2.6, quiet[Math.floor(quiet.length * 0.95)]! * 1.6));
  const edge = flags(m, j => grade[j]! > edgeAt);
  const clearance = Math.max(2, Math.round(Math.min(w, h) * 0.005));
  const fromEdge = chamferDistance(edge, w, h, 60);

  const fieldAt = (field: PlainSweepAnalysis, x: number, y: number, c: number): number => {
    const X = Math.min(width - 1, x * k + (k >> 1)), Y = Math.min(height - 1, y * k + (k >> 1));
    const { gw, grid } = field, x0 = field.x0T[X]!, x1 = field.x1T[X]!, fx = field.fxT[X]!, y0 = field.y0T[Y]!, y1 = field.y1T[Y]!, fy = field.fyT[Y]!;
    return (grid[(y0 * gw + x0) * 3 + c]! * (1 - fx) + grid[(y0 * gw + x1) * 3 + c]! * fx) * (1 - fy)
      + (grid[(y1 * gw + x0) * 3 + c]! * (1 - fx) + grid[(y1 * gw + x1) * 3 + c]! * fx) * fy;
  };
  const queue = new Int32Array(m), foreign = new Uint8Array(m);
  const backdrop = new Uint8Array(m);
  let head = 0, tail = 0;
  const open = new Uint8Array(m);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = y * w + x;
    if (fromEdge[j]! <= clearance * 3) continue;
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < 3; c++) { const r = linearOf(soft[j * 3 + c]!) / Math.max(0.05, linearOf(fieldAt(sweep, x, y, c))); lo = Math.min(lo, r); hi = Math.max(hi, r); }
    if (lo >= 0.3 && hi <= 1.12 && hi - lo <= 0.11) open[j] = 1;
  }
  const reach = (j: number): void => { if (open[j] && !backdrop[j]) { backdrop[j] = 1; queue[tail++] = j; } };
  // Only the frame's own border seeds the growth: the coarse sweep may already have claimed part of a pale product.
  const rim = clearance + 1;
  const seedRim = (): void => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x <= rim || y <= rim || x >= w - 1 - rim || y >= h - 1 - rim) && cleanShare[y * w + x] === 1) reach(y * w + x);
  };
  seedRim();
  const spread = (accept: (j: number) => void): void => {
    while (head < tail) {
      const j = queue[head++]!, x = j % w;
      if (x > 0) accept(j - 1); if (x < w - 1) accept(j + 1);
      if (j >= w) accept(j - w); if (j < m - w) accept(j + w);
    }
  };
  spread(reach);
  // Give back the clearance ring, up to the edge itself.
  const back = (mask: Uint8Array): void => {
    for (let step = 0; step < clearance + 1; step++) {
      const add: number[] = [];
      for (let j = 0; j < m; j++) {
        if (mask[j] || edge[j]) continue;
        const x = j % w;
        if ((x > 0 && mask[j - 1]) || (x < w - 1 && mask[j + 1]) || (j >= w && mask[j - w]) || (j < m - w && mask[j + w])) add.push(j);
      }
      for (const j of add) mask[j] = 1;
    }
  };
  back(backdrop);

  // Robust smooth surface: cells darker than it (shadows) lose their say.
  const stride = Math.max(1, Math.floor(Math.sqrt(m / 12000)));
  const cells: number[] = [];
  for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) if (backdrop[y * w + x]) cells.push(y * w + x);
  if (cells.length < 200) return null;
  const say = new Float64Array(cells.length).fill(1), t = new Float64Array(TERMS);
  let coefficients: Float64Array[] = [];
  for (let pass = 0; pass < 8; pass++) {
    const a = new Float64Array(TERMS * TERMS), b = [new Float64Array(TERMS), new Float64Array(TERMS), new Float64Array(TERMS)];
    for (let s = 0; s < cells.length; s++) {
      const j = cells[s]!, x = j % w;
      terms(x / w * 2 - 1, (j - x) / w / h * 2 - 1, t);
      for (let r = 0; r < TERMS; r++) {
        const v = say[s]! * t[r]!;
        for (let q = 0; q < TERMS; q++) a[r * TERMS + q]! += v * t[q]!;
        for (let c = 0; c < 3; c++) b[c]![r]! += v * soft[j * 3 + c]!;
      }
    }
    for (let r = 0; r < TERMS; r++) a[r * TERMS + r]! += 1e-3 * cells.length * (r > 5 ? 1 : r > 2 ? 0.3 : 0);
    const next = b.map(v => solve(a, v));
    if (next.some(v => v === null)) return null;
    coefficients = next as Float64Array[];
    for (let s = 0; s < cells.length; s++) {
      const j = cells[s]!, x = j % w;
      terms(x / w * 2 - 1, (j - x) / w / h * 2 - 1, t);
      let d = 0;
      for (let c = 0; c < 3; c++) { let p = 0; for (let r = 0; r < TERMS; r++) p += coefficients[c]![r]! * t[r]!; d += (soft[j * 3 + c]! - p) / 3; }
      say[s] = d >= -4 ? (d <= 8 ? 1 : 8 / d) : (4 / d) ** 2 * 0.5;
    }
  }
  const surface = new Float64Array(m * 3), depth = new Float64Array(m);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = y * w + x;
    terms(x / w * 2 - 1, y / h * 2 - 1, t);
    let have = 0, want = 0;
    for (let c = 0; c < 3; c++) {
      let p = 0;
      for (let r = 0; r < TERMS; r++) p += coefficients[c]![r]! * t[r]!;
      surface[j * 3 + c] = Math.max(1, Math.min(255, p));
      have += linearOf(soft[j * 3 + c]!); want += linearOf(surface[j * 3 + c]!);
    }
    depth[j] = 1 - have / Math.max(0.05, want);
  }

  // Growth can enter a pale product through a blurred edge. Uneven light only darkens the backdrop and keeps its
  // hue, so a brighter or differently tinted area is the product; growth restarts without it.
  const tint = new Float64Array(m * 3), backdropBlurred = boxBlur(new Float64Array(backdrop), w, h, 3, 2);
  for (let c = 0; c < 3; c++) {
    const channel = weightedMean(j => linearOf(soft[j * 3 + c]!) / Math.max(0.05, linearOf(surface[j * 3 + c]!)), backdrop, backdropBlurred, w, h, 3);
    for (let j = 0; j < m; j++) tint[j * 3 + c] = channel[j]!;
  }
  for (let j = 0; j < m; j++) {
    const known = backdrop[j] === 1;
    if (!known && fromEdge[j]! <= clearance * 3) continue;
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < 3; c++) {
      const r = known ? tint[j * 3 + c]! : linearOf(soft[j * 3 + c]!) / Math.max(0.05, linearOf(surface[j * 3 + c]!));
      lo = Math.min(lo, r); hi = Math.max(hi, r);
    }
    const product = lo < 0.3 || hi - lo > PRODUCT_TINT || lo > (hi - lo <= PLAIN_TINT ? PLAIN_LIGHT : PRODUCT_LIGHT);
    // The surface now judges every cell, including those the coarse sweep had misread.
    open[j] = product || fromEdge[j]! <= clearance * 3 ? 0 : 1;
    if (known && product) foreign[j] = 1;
  }
  backdrop.fill(0); head = 0; tail = 0;
  seedRim(); spread(reach); back(backdrop);
  for (let j = 0; j < m; j++) if (foreign[j]) backdrop[j] = 0;

  // Shadows: smooth dark areas beside the product, traced out to their faint foot.
  const product = new Uint8Array(m);
  for (let j = 0; j < m; j++) product[j] = backdrop[j] ? 0 : 1;
  const byProduct = chamferDistance(product, w, h, 60);
  const shadow = new Uint8Array(m), unsure = new Uint8Array(m);
  const levels = 200, buckets: number[][] = Array.from({ length: levels + 1 }, () => []), carried = new Float64Array(m).fill(-1);
  const offer = (j: number, value: number): void => {
    if (!backdrop[j] || depth[j]! <= SHADOW_FOOT) return;
    const v = Math.min(value, depth[j]!);
    if (v > carried[j]!) { carried[j] = v; buckets[Math.max(0, Math.min(levels, Math.round(v * levels)))]!.push(j); }
  };
  for (let j = 0; j < m; j++) if (byProduct[j]! < 24 && depth[j]! >= SHADOW_DEPTH) offer(j, 1);
  for (let level = levels; level >= 0; level--) for (let s = 0; s < buckets[level]!.length; s++) {
    const j = buckets[level]![s]!, x = j % w, v = carried[j]!;
    if (shadow[j]) continue;
    shadow[j] = 1;
    const pass = (q: number): void => { if (depth[q]! <= v + SHADOW_RISE) offer(q, v); };
    if (x > 0) pass(j - 1); if (x < w - 1) pass(j + 1); if (j >= w) pass(j - w); if (j < m - w) pass(j + w);
  }
  // A deeper core that the walk could not climb into still belongs to the shadow around it; one that runs off the frame does not.
  const core = flags(m, j => backdrop[j] === 1 && !shadow[j]);
  floodComponents(core, w, h, queue, (cellsOf, count) => {
    for (let s = 0; s < count; s++) { const j = cellsOf[s]!, x = j % w; if (x === 0 || x === w - 1 || j < w || j >= m - w) return; }
    if (count < m * 0.05) for (let s = 0; s < count; s++) shadow[cellsOf[s]!] = 1;
  });
  for (let j = 0; j < m; j++) if (backdrop[j] && !shadow[j] && depth[j]! > UNEXPLAINED) unsure[j] = 1;

  // Final field: the photo's own backdrop where it is unshadowed, bridged under shadows and products.
  const field = new Float64Array(m * 3);
  const radius = Math.max(2, Math.round(Math.min(w, h) * 0.008));
  const wide = Math.max(6, Math.round(Math.min(w, h) * 0.04));
  const lit = flags(m, j => backdrop[j] === 1 && !shadow[j]);
  const nearW = boxBlur(new Float64Array(lit), w, h, radius, 2), farW = boxBlur(new Float64Array(lit), w, h, wide, 2);
  for (let c = 0; c < 3; c++) {
    const residual = (j: number): number => mean[j * 3 + c]! - surface[j * 3 + c]!;
    const near = weightedMean(residual, lit, nearW, w, h, radius), far = weightedMean(residual, lit, farW, w, h, wide);
    for (let j = 0; j < m; j++) {
      const a = Math.min(1, nearW[j]! * 2), b = Math.min(1, farW[j]! * 4);
      field[j * 3 + c] = Math.max(1, Math.min(255, surface[j * 3 + c]! + near[j]! * a + (1 - a) * far[j]! * b));
    }
  }

  // Pockets: flat openings inside the product that carry the backdrop's own colour.
  const pocket = new Uint8Array(m), flat = new Uint8Array(m), own = new Uint8Array(m);
  for (let j = 0; j < m; j++) if (!backdrop[j] && !edge[j] && fromEdge[j]! > 3) {
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < 3; c++) { const r = linearOf(soft[j * 3 + c]!) / Math.max(0.05, linearOf(field[j * 3 + c]!)); lo = Math.min(lo, r); hi = Math.max(hi, r); }
    if (lo >= 0.9 && hi <= 1.06 && hi - lo <= 0.035) flat[j] = 1;
  }
  floodComponents(flat, w, h, queue, (cellsOf, count) => {
    if (count < 12 || count > m * 0.25) return;
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (let s = 0; s < count; s++) { const j = cellsOf[s]!, x = j % w, y = (j - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (count / ((x1 - x0 + 1) * (y1 - y0 + 1)) > 0.88) return;
    // Even tone at the backdrop's own level, and a strong step to whatever surrounds it: a pale label or a
    // glint fails one of these.
    for (let c = 0; c < 3; c++) {
      let sum = 0, square = 0;
      for (let s = 0; s < count; s++) { const j = cellsOf[s]!, r = linearOf(soft[j * 3 + c]!) / Math.max(0.05, linearOf(field[j * 3 + c]!)); sum += r; square += r * r; }
      const level = sum / count;
      if (Math.abs(level - 1) > 0.06 || Math.sqrt(Math.max(0, square / count - level * level)) > 0.012) return;
    }
    let border = 0, strong = 0;
    const reachOut = 7;
    for (let y = Math.max(0, y0 - reachOut); y <= Math.min(h - 1, y1 + reachOut); y++) for (let x = Math.max(0, x0 - reachOut); x <= Math.min(w - 1, x1 + reachOut); x++) own[y * w + x] = 0;
    for (let s = 0; s < count; s++) own[cellsOf[s]!] = 1;
    for (let s = 0; s < count; s++) {
      const j = cellsOf[s]!, x = j % w, y = (j - x) / w;
      for (let d = 0; d < 4; d++) {
        const dx = d === 0 ? -1 : d === 1 ? 1 : 0, dy = d === 2 ? -1 : d === 3 ? 1 : 0;
        if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) { border++; continue; }
        if (own[(y + dy) * w + x + dx]) continue;
        border++;
        const q = Math.max(0, Math.min(h - 1, y + dy * reachOut)) * w + Math.max(0, Math.min(w - 1, x + dx * reachOut));
        if (Math.max(Math.abs(soft[q * 3]! - field[q * 3]!), Math.abs(soft[q * 3 + 1]! - field[q * 3 + 1]!), Math.abs(soft[q * 3 + 2]! - field[q * 3 + 2]!)) > 24) strong++;
      }
    }
    if (strong < border * 0.75) return;
    for (let s = 0; s < count; s++) pocket[cellsOf[s]!] = 1;
  });

  return { k, w, h, clearance, mean, soft, surface, field, grade, backdrop, unsure, pocket };
}

/** Copies the rim that `paint` fades beside a padded side. */
function copyRim(source: DecodedSource, from: Uint8Array, to: Uint8Array): void {
  const { width, height } = source, rim = Math.min(fadeOf(source), width, height);
  for (let y = 0; y < height; y++) {
    const row = y * width * 4, end = row + width * 4;
    if (y < rim || height - 1 - y < rim) { to.set(from.subarray(row, end), row); continue; }
    to.set(from.subarray(row, row + rim * 4), row);
    to.set(from.subarray(end - rim * 4, end), end - rim * 4);
  }
}

/** The sweep on the judged grid: it knows the backdrop the first one missed. */
function secondSweep({ width, height, rgba }: DecodedSource, sweep: PlainSweepAnalysis, { k, w, h, soft, field, backdrop, pocket }: JudgedBackdrop): PlainSweepAnalysis {
  const x0T = new Int32Array(width), x1T = new Int32Array(width), fxT = new Float64Array(width);
  const y0T = new Int32Array(height), y1T = new Int32Array(height), fyT = new Float64Array(height);
  const axis = (length: number, count: number, a: Int32Array, b: Int32Array, f: Float64Array) => {
    for (let v = 0; v < length; v++) {
      const g = Math.max(0, Math.min(count - 1, (v + 0.5) / k - 0.5));
      a[v] = Math.floor(g); b[v] = Math.min(count - 1, a[v]! + 1); f[v] = g - a[v]!;
    }
  };
  axis(width, w, x0T, x1T, fxT); axis(height, h, y0T, y1T, fyT);
  const cleanSweep = sweep.cleanSweep.slice(), sweepShadow = sweep.sweepShadow.slice(), analysisAlpha = sweep.analysisAlpha.slice();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cx = Math.min(w - 1, Math.floor(x / k)), cy = Math.min(h - 1, Math.floor(y / k)), j = cy * w + cx, i = y * width + x;
    if ((!backdrop[j] && !pocket[j]) || cleanSweep[i]) continue;
    let diff = 0, noise = 0;
    for (let c = 0; c < 3; c++) { diff = Math.max(diff, Math.abs(rgba[i * 4 + c]! - field[j * 3 + c]!)); noise = Math.max(noise, Math.abs(rgba[i * 4 + c]! - soft[j * 3 + c]!)); }
    if (noise > sweep.sweepThreshold) continue;
    sweepShadow[i] = 1;
    if (diff <= sweep.sweepThreshold) { cleanSweep[i] = 1; analysisAlpha[i] = 0; } else analysisAlpha[i] = 64;
  }
  return { ...sweep, gw: w, gh: h, grid: field, x0T, x1T, fxT, y0T, y1T, fyT, cleanSweep, sweepShadow, analysisAlpha, dist3: chamferDistance(cleanSweep, width, height) };
}

/** Paints the backdrop the first sweep missed into `today`. */
export function mendBackdropPatches(source: DecodedSource, sweep: PlainSweepAnalysis, judged: JudgedBackdrop, today: Uint8Array, paint: PaintSweep, earlier?: MendDraft): BackdropMend | null {
  const { width, height } = source, { k, w, h, clearance, mean, soft, surface, field, backdrop, unsure, pocket } = judged, m = w * h;
  const queue = new Int32Array(m);
  // Painting again doubles the cost, and most photos hold nothing to mend.
  let promising = 0;
  for (let y = 0; y < h && promising < 12; y++) for (let x = 0; x < w; x++) {
    const j = y * w + x;
    if (unsure[j] || (!backdrop[j] && !pocket[j])) continue;
    const p = ((y * k + (k >> 1)) * width + x * k + (k >> 1)) * 4;
    let expected = 0;
    for (let c = 0; c < 3; c++) expected += Math.min(255, 255 * mean[j * 3 + c]! / field[j * 3 + c]! + 4) / 3;
    if (expected - (today[p]! + today[p + 1]! + today[p + 2]!) / 3 >= 6) promising++;
  }
  if (promising < 12) return null;

  const mended = earlier?.mended ?? secondSweep(source, sweep, judged), { cleanSweep, analysisAlpha } = mended;
  const after = earlier ? earlier.after.slice() : today.slice();
  if (earlier) copyRim(source, today, after);
  paint(mended, after, { unlessWhite: true, border: earlier !== undefined });

  // Mend only where a visible patch goes away; every other pixel keeps today's rendering.
  const gain = new Float64Array(m);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = y * w + x;
    if (unsure[j] || (!backdrop[j] && !pocket[j])) continue;
    let sum = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
      const p = ((y * k + dy) * width + x * k + dx) * 4;
      sum += (after[p]! + after[p + 1]! + after[p + 2]! - today[p]! - today[p + 1]! - today[p + 2]!) / 3;
    }
    gain[j] = sum / (k * k);
  }
  const change = flags(m, j => gain[j]! > 1.5), chosen = new Uint8Array(m);
  let patches = 0, pixels = 0;
  floodComponents(change, w, h, queue, (cellsOf, count) => {
    let visible = 0, plain = 0;
    const hue = [0, 0, 0];
    for (let s = 0; s < count; s++) {
      const j = cellsOf[s]!;
      if (gain[j]! >= 5) visible++; if (gain[j]! >= 9) plain++;
      for (let c = 0; c < 3; c++) hue[c]! += linearOf(soft[j * 3 + c]!) / Math.max(0.05, linearOf(surface[j * 3 + c]!)) / count;
    }
    // Each area answers for itself: beside a real patch, a faint one may be a white garment or the tail of a shadow.
    if (visible < Math.max(24, m * 0.0003) || plain < 12 || Math.max(...hue) - Math.min(...hue) > PATCH_TINT) return;
    patches++;
    pixels += count * k * k;
    for (let s = 0; s < count; s++) chosen[cellsOf[s]!] = 1;
  });
  if (!patches) return null;
  // Take in the product's edge beside a patch, then fade out over cells that look the same either way.
  const bounds = chamferDistance(chosen, w, h, 60);
  const analysis = sweep.analysisAlpha.slice(), rawSubject = sweep.rawSubject?.slice();
  let freed = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, d = bounds[Math.min(h - 1, Math.floor(y / k)) * w + Math.min(w - 1, Math.floor(x / k))]! / 3;
    const share = Math.max(0, Math.min(1, 1 - (d - clearance - 3) / 4));
    if (!share) continue;
    for (let c = 0; c < 3; c++) today[i * 4 + c] = Math.round(today[i * 4 + c]! + Math.max(0, after[i * 4 + c]! - today[i * 4 + c]!) * share);
    if (share < 1) continue;
    analysis[i] = analysisAlpha[i]!;
    if (cleanSweep[i] && sweep.rawSubject?.[i]) { rawSubject![i] = 0; freed++; }
  }
  return { analysisAlpha: analysis, rawSubject: freed ? rawSubject! : null, patches, pixels, draft: { mended, after } };
}
