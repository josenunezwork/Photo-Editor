import { srgbToLinearChannel } from '@/lib/color/color';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { chamferDistance, type JudgedBackdrop } from './backdropPatches';
import type { PlainSweepAnalysis } from './consistency';

const OUTLINE_CELLS = 4;
const EDGE_BLEND = 2;
const CLEAR_EDGE = 60, CLEAR_EDGE_CELLS = 3;
const WHITE_BACKDROP = 253, QUIET_MOVE = 3, QUIET_CELLS = 24;
const RIM_CELLS = [3, 7] as const, WHITE_RIM = 250, NEAR_CELLS = 5;
// Measured --keep-tone band: [3, 7] moved solid product pixels, while [1, 3] brought back gray rims.
const KEEP_RIM_CELLS = [2, 5] as const;
const GAP_BRIGHT = 1, GAP_SHADE = 9, GAP_TINT = 6;
const FOOT_SHARE = 0.01;
const HOLE_SHARE = 0.002, HOLE_TINT = 0.06;
const LONE_HOLE_SHARE = 0.01;
const SEAM_PIXELS = 12;
const MOVED_MIN = 4, MOVED_CELLS = 16;
const DOUBT_MIN = 10;
const OPENING_OFF = 2.5, OPENING_TINT = 2.5, OPENING_SPREAD = 2.2, OPENING_STEP = 5, OPENING_CELLS = 25;
const OPENING_SHADE = 12;
const SHADOW_LIGHT_MIN = 0.3, SHADOW_LIGHT_MAX = 1.02, SHADOW_TINT = 0.09, SHADOW_STEP = 8;
const SHADOW_CONTACT = 0.15;

export interface ProductGuard {
  readonly keep: Uint8Array;
  readonly k: number;
  readonly inner: Uint8Array;
  readonly nearEdge: Uint8Array;
  readonly quiet: Uint8Array | null;
}

const toLinear = Float64Array.from({ length: 256 }, (_, v) => srgbToLinearChannel(v / 255));

function areas(mask: Uint8Array, w: number, h: number, visit: (cells: Int32Array, count: number) => void): void {
  const m = w * h, seen = new Uint8Array(m), queue = new Int32Array(m);
  for (let s = 0; s < m; s++) {
    if (!mask[s] || seen[s]) continue;
    let head = 0, tail = 0;
    queue[tail++] = s; seen[s] = 1;
    while (head < tail) {
      const j = queue[head++]!, x = j % w;
      if (x > 0 && mask[j - 1] && !seen[j - 1]) { seen[j - 1] = 1; queue[tail++] = j - 1; }
      if (x < w - 1 && mask[j + 1] && !seen[j + 1]) { seen[j + 1] = 1; queue[tail++] = j + 1; }
      if (j >= w && mask[j - w] && !seen[j - w]) { seen[j - w] = 1; queue[tail++] = j - w; }
      if (j < m - w && mask[j + w] && !seen[j + w]) { seen[j + w] = 1; queue[tail++] = j + w; }
    }
    visit(queue, tail);
  }
}

function distanceTo(state: Uint8Array, value: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h).fill(1e6);
  const step = (j: number, from: number, cost: number): void => { if (out[from]! + cost < out[j]!) out[j] = out[from]! + cost; };
  for (let j = 0; j < out.length; j++) if (state[j] === value) out[j] = 0;
  for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) {
    if (x > 0) step(j, j - 1, 1);
    if (y > 0) { step(j, j - w, 1); if (x > 0) step(j, j - w - 1, 1.4); if (x < w - 1) step(j, j - w + 1, 1.4); }
  }
  for (let y = h - 1, j = w * h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, j--) {
    if (x < w - 1) step(j, j + 1, 1);
    if (y < h - 1) { step(j, j + w, 1); if (x > 0) step(j, j + w - 1, 1.4); if (x < w - 1) step(j, j + w + 1, 1.4); }
  }
  return out;
}

function contrastNear({ w, h, soft, field }: JudgedBackdrop): Uint8Array {
  const own = new Uint8Array(w * h), rows = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let j = 0; j < own.length; j++) for (let c = 0; c < 3; c++) own[j] = Math.max(own[j]!, Math.min(255, Math.abs(soft[j * 3 + c]! - field[j * 3 + c]!)));
  for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) for (let d = -Math.min(OUTLINE_CELLS, x); d <= Math.min(OUTLINE_CELLS, w - 1 - x); d++) rows[j] = Math.max(rows[j]!, own[j + d]!);
  for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) for (let d = -Math.min(OUTLINE_CELLS, y); d <= Math.min(OUTLINE_CELLS, h - 1 - y); d++) out[j] = Math.max(out[j]!, rows[j + d * w]!);
  return out;
}

const PRODUCT = 0, FREE = 1, SHADOW = 2;

function sortCells({ w, h, clearance, soft, field, grade, backdrop, pocket }: JudgedBackdrop): Uint8Array {
  const m = w * h, state = new Uint8Array(m), like = new Uint8Array(m);
  for (let j = 0; j < m; j++) {
    if (backdrop[j] || pocket[j]) { state[j] = FREE; continue; }
    if (grade[j]! > OPENING_STEP) continue;
    let off = 0;
    for (let c = 0; c < 3; c++) off = Math.max(off, Math.abs(soft[j * 3 + c]! - field[j * 3 + c]!));
    if (off <= OPENING_SHADE + OPENING_OFF) like[j] = 1;
  }
  const depth = distanceTo(like, 0, w, h);
  areas(like, w, h, (cells, count) => {
    if (count < OPENING_CELLS) return;
    let low = Infinity, high = -Infinity, touches = false, widest = 0;
    for (let s = 0; s < count; s++) widest = Math.max(widest, depth[cells[s]!]!);
    for (let s = 0; s < count && !touches; s++) {
      const j = cells[s]!, x = j % w;
      touches = (x > 0 && backdrop[j - 1] === 1) || (x < w - 1 && backdrop[j + 1] === 1) || (j >= w && backdrop[j - w] === 1) || (j < m - w && backdrop[j + w] === 1);
    }
    if (touches && widest > clearance + 1) return;
    for (let c = 0; c < 3; c++) {
      let sum = 0, square = 0;
      for (let s = 0; s < count; s++) { const v = soft[cells[s]! * 3 + c]! - field[cells[s]! * 3 + c]!; sum += v; square += v * v; }
      const off = sum / count;
      if (square / count - off * off > OPENING_SPREAD ** 2) return;
      low = Math.min(low, off); high = Math.max(high, off);
    }
    if (low < (touches ? -OPENING_OFF : -OPENING_SHADE) || high > OPENING_OFF || high - low > OPENING_TINT) return;
    for (let s = 0; s < count; s++) state[cells[s]!] = FREE;
  });

  // Growing inward from the backdrop, so a gray part the product encloses is never taken for its shadow.
  const dark = new Uint8Array(m), queue: number[] = [];
  const reach = (j: number): void => {
    if (state[j] !== PRODUCT || dark[j] || grade[j]! > SHADOW_STEP) return;
    let low = Infinity, high = 0;
    for (let c = 0; c < 3; c++) {
      const light = toLinear[Math.round(soft[j * 3 + c]!)]! / Math.max(0.05, toLinear[Math.round(field[j * 3 + c]!)]!);
      low = Math.min(low, light); high = Math.max(high, light);
    }
    if (low < SHADOW_LIGHT_MIN || high > SHADOW_LIGHT_MAX || high - low > SHADOW_TINT) return;
    dark[j] = 1; queue.push(j);
  };
  const spread = (j: number): void => { const x = j % w; if (x > 0) reach(j - 1); if (x < w - 1) reach(j + 1); if (j >= w) reach(j - w); if (j < m - w) reach(j + w); };
  for (let j = 0; j < m; j++) if (backdrop[j]) spread(j);
  for (let head = 0; head < queue.length; head++) spread(queue[head]!);
  let solid = 0;
  for (let j = 0; j < m; j++) if (state[j] === PRODUCT && !dark[j]) solid++;
  areas(dark, w, h, (cells, count) => {
    let contact = 0, open = 0;
    for (let s = 0; s < count; s++) {
      const j = cells[s]!, x = j % w;
      for (const [q, inside] of [[j - 1, x > 0], [j + 1, x < w - 1], [j - w, j >= w], [j + w, j < m - w]] as const) {
        if (!inside || dark[q]) continue;
        if (state[q] === FREE) open++; else contact++;
      }
    }
    if (count > solid || contact < (contact + open) * SHADOW_CONTACT) return;
    for (let s = 0; s < count; s++) state[cells[s]!] = SHADOW;
  });
  return state;
}

export function guardProduct({ width, height, rgba }: DecodedSource, sweep: PlainSweepAnalysis, judged: JudgedBackdrop | null): ProductGuard {
  const n = width * height, { cleanSweep, sweepShadow } = sweep, k = judged?.k ?? 1, silhouette = sweep.closedSubject ?? sweep.analysisAlpha;
  const free = new Uint8Array(n), keep = new Uint8Array(n);
  let state: Uint8Array | null = null, share: Uint8Array | null = null, toShadow: Float32Array | null = null, quiet: Uint8Array | null = null, w = width, h = height;
  const cellOf = (i: number): number => { const x = i % width; return Math.min(h - 1, Math.floor((i - x) / width / k)) * w + Math.min(w - 1, Math.floor(x / k)); };
  if (judged) {
    ({ w, h } = judged);
    state = sortCells(judged);
    const toFree = distanceTo(state, FREE, w, h), toProduct = distanceTo(state, PRODUCT, w, h);
    toShadow = distanceTo(state, SHADOW, w, h);
    if (Math.min(...sweep.borderRgb) >= WHITE_BACKDROP) {
      quiet = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (toProduct[cellOf(i)]! <= QUIET_CELLS) quiet[i] = 1;
    }
    share = new Uint8Array(w * h).fill(255);
    for (let j = 0; j < w * h; j++) if (state[j] === SHADOW) share[j] = Math.round(255 * toFree[j]! / (toFree[j]! + toProduct[j]!));
  }
  for (let i = 0; i < n; i++) if (state ? state[cellOf(i)] === FREE : silhouette[i]! < 128) free[i] = 1;
  const contrast = judged ? contrastNear(judged) : null;
  const underHalf = (i: number): boolean => {
    const j = cellOf(i);
    if (!judged || contrast![j]! < CLEAR_EDGE) return false;
    for (let c = 0; c < 3; c++) {
      const off = rgba[i * 4 + c]! - judged.field[j * 3 + c]!;
      if (off > OPENING_OFF * 2 || -off > contrast![j]! / 2) return false;
    }
    return true;
  };
  let edge: number[] = [];
  for (let i = 0; i < n; i++) if (free[i]) {
    const x = i % width;
    if ((x > 0 && !free[i - 1]) || (x < width - 1 && !free[i + 1]) || (i >= width && !free[i - width]) || (i < n - width && !free[i + width])) edge.push(i);
  }
  for (let step = 0; step < OUTLINE_CELLS * k && edge.length; step++) {
    const next: number[] = [];
    const offer = (j: number): void => { if (!free[j] && state?.[cellOf(j)] !== SHADOW && (cleanSweep[j] || sweepShadow[j] || (step < CLEAR_EDGE_CELLS * k && underHalf(j)))) { free[j] = 1; next.push(j); } };
    for (const i of edge) {
      const x = i % width;
      if (x > 0) offer(i - 1); if (x < width - 1) offer(i + 1);
      if (i >= width) offer(i - width); if (i < n - width) offer(i + width);
    }
    edge = next;
  }
  const distance = chamferDistance(free, width, height, 255);
  const curve = Uint8Array.from({ length: 256 }, (_, d) => {
    const t = Math.max(0, Math.min(1, (d / 3 - 0.5) / (EDGE_BLEND * k)));
    return Math.round(t * t * (3 - 2 * t) * 255);
  });
  for (let i = 0; i < n; i++) keep[i] = share && distance[i] ? Math.min(curve[distance[i]!]!, share[cellOf(i)]!) : curve[distance[i]!]!;
  const inner = new Uint8Array(n), whole = Math.min(...sweep.borderRgb) < WHITE_RIM ? new Uint8Array(n) : keep, nearEdge = new Uint8Array(n), nearAt = Math.min(254, 3 * NEAR_CELLS * k);
  const fadeIn = ([from, to]: readonly [number, number]): Uint8Array => Uint8Array.from({ length: 256 }, (_, d) => {
    const t = Math.max(0, Math.min(1, (d / 3 / k - from) / (to - from)));
    return d === 255 ? 255 : Math.round(t * t * (3 - 2 * t) * 255);
  });
  const late = fadeIn(RIM_CELLS), keepLate = fadeIn(KEEP_RIM_CELLS);
  for (let i = 0; i < n; i++) {
    if (!keep[i]) continue;
    const j = cellOf(i), x = i % width, y = (i - x) / width;
    if (distance[i]! <= nearAt || (toShadow && toShadow[j]! <= NEAR_CELLS) || Math.min(x, y, width - 1 - x, height - 1 - y) < NEAR_CELLS * k) nearEdge[i] = 1;
    const bright = judged && contrast![j]! < CLEAR_EDGE && [0, 1, 2].every(c => rgba[i * 4 + c]! > judged.field[j * 3 + c]! + OPENING_OFF);
    if (state?.[j] !== SHADOW) inner[i] = bright ? keep[i]! : Math.min(keep[i]!, late[distance[i]!]!);
    if (whole !== keep) whole[i] = bright ? keep[i]! : Math.min(keep[i]!, keepLate[distance[i]!]!);
  }
  return { keep: whole, inner, k, quiet, nearEdge };
}

function sortArea(rgba: Uint8Array, pixels: Int32Array, lighter: Uint8Array, nearEdge: boolean, width: number, height: number, { w, h, k, field }: JudgedBackdrop): 'backdrop' | 'product' | 'hole' {
  const off = [0, 0, 0], light = [0, 0, 0];
  let count = 0;
  for (const i of pixels) {
    if (lighter[i]! < 2) continue;
    const x = i % width, j = Math.min(h - 1, Math.floor((i - x) / width / k)) * w + Math.min(w - 1, Math.floor(x / k));
    for (let c = 0; c < 3; c++) {
      off[c]! += rgba[i * 4 + c]! - field[j * 3 + c]!;
      light[c]! += toLinear[rgba[i * 4 + c]!]! / Math.max(0.05, toLinear[Math.round(field[j * 3 + c]!)]!);
    }
    count++;
  }
  const mean = off.map(v => v / count), high = Math.max(...mean), low = Math.min(...mean);
  if (high > GAP_BRIGHT) return 'product';
  if (low >= -GAP_SHADE && high - low <= GAP_TINT) return 'backdrop';
  if (nearEdge) return count < width * height * FOOT_SHARE ? 'backdrop' : 'product';
  return Math.max(...light) - Math.min(...light) <= HOLE_TINT * count ? 'hole' : 'product';
}

/**
 * Gives product that `corrected` lightened its own tone back, and returns how many visibly lightened pixels it left because they may
 * be product or backdrop. Only damage well inside the product counts, so a photo without any keeps every byte.
 */
export function restoreDamaged(rgba: Uint8Array, tone: readonly Uint8Array[], corrected: Uint8Array, alpha: Uint8Array, width: number, height: number, { inner, k, nearEdge }: ProductGuard, judged: JudgedBackdrop | null): number {
  const n = width * height, lighter = new Uint8Array(n);
  let any = 0, unsure = 0;
  for (let i = 0; i < n; i++) if (inner[i] && alpha[i]) {
    const p = i * 4, most = Math.max(corrected[p]! - tone[0]![rgba[p]!]!, corrected[p + 1]! - tone[1]![rgba[p + 1]!]!, corrected[p + 2]! - tone[2]![rgba[p + 2]!]!);
    if (most > 0) lighter[i] = 1;
    if (most > MOVED_MIN && inner[i] === 255) { lighter[i] = most > DOUBT_MIN ? 3 : 2; any++; }
  }
  if (any <= MOVED_CELLS * k * k) return 0;
  let found: { pixels: Int32Array; damaged: number; doubt: number; hole: boolean }[] = [];
  const owned = (i: number, c: number): number => corrected[i * 4 + c]! + (tone[c]![rgba[i * 4 + c]!]! - corrected[i * 4 + c]!) * inner[i]! / 255;
  const seam = (cells: Int32Array, count: number): number => {
    let steps = 0;
    for (let s = 0; s < count; s++) {
      const i = cells[s]!, x = i % width;
      for (const [q, inside] of [[i - 1, x > 0], [i + 1, x < width - 1], [i - width, i >= width], [i + width, i < n - width]] as const) {
        if (!inside || lighter[q]) continue;
        let step = 0;
        for (let c = 0; c < 3; c++) step = Math.max(step, Math.abs(owned(i, c) - corrected[q * 4 + c]!) - Math.abs(rgba[i * 4 + c]! - rgba[q * 4 + c]!));
        if (step > MOVED_MIN) { steps++; break; }
      }
    }
    return steps;
  };
  areas(lighter, width, height, (cells, count) => {
    let damaged = 0, doubt = 0, near = 0;
    for (let s = 0; s < count; s++) { const level = lighter[cells[s]!]!; if (level > 1) damaged++; if (level > 2) doubt++; if (nearEdge[cells[s]!]) near++; }
    if (!damaged) return;
    const pixels = cells.slice(0, count), patch = seam(cells, count) > SEAM_PIXELS * k;
    const kind = patch ? 'backdrop' : judged ? sortArea(rgba, pixels, lighter, near > 0, width, height, judged) : 'product';
    if (kind !== 'backdrop') found.push({ pixels, damaged, doubt, hole: kind === 'hole' });
    else unsure += doubt;
  });
  let holes = 0, others = 0, largest = 0, doubtful = 0;
  for (const { damaged, doubt, hole } of found) if (hole) { holes += damaged; doubtful += doubt; largest = Math.max(largest, damaged); } else if (damaged > MOVED_CELLS * k * k) others += damaged;
  if (holes > others && holes < n * (largest * 2 > holes ? LONE_HOLE_SHARE : HOLE_SHARE)) { found = found.filter(area => !area.hole); unsure += doubtful; }
  if (found.some(area => area.damaged > MOVED_CELLS * k * k)) for (const { pixels } of found) for (const i of pixels) blendOwn(rgba, tone, corrected, i, inner[i]! / 255);
  return unsure;
}

function blendOwn(rgba: Uint8Array, tone: readonly Uint8Array[], corrected: Uint8Array, i: number, share: number): void {
  for (let c = 0, p = i * 4; c < 3; c++, p++) corrected[p] = Math.round(corrected[p]! + (tone[c]![rgba[p]!]! - corrected[p]!) * share);
}

export function keepProduct(rgba: Uint8Array, tone: readonly Uint8Array[], corrected: Uint8Array, alpha: Uint8Array, { keep, quiet }: ProductGuard): void {
  for (let i = 0; i < keep.length; i++) {
    if (!alpha[i]) continue;
    let share = keep[i]! / 255;
    if (quiet?.[i] && [0, 1, 2].every(c => Math.abs(corrected[i * 4 + c]! - tone[c]![rgba[i * 4 + c]!]!) <= QUIET_MOVE)) share = 1;
    if (share) blendOwn(rgba, tone, corrected, i, share);
  }
}

export function changedInside(rgba: Uint8Array, tone: readonly Uint8Array[], corrected: Uint8Array, outline: Uint8Array, width: number, height: number, k: number): number {
  const outside = new Uint8Array(outline.length), blend = 3 * (EDGE_BLEND * k + 1);
  for (let i = 0; i < outside.length; i++) if (outline[i]! < 128) outside[i] = 1;
  const distance = chamferDistance(outside, width, height, Math.min(255, blend + 3));
  let changed = 0;
  for (let i = 0; i < distance.length; i++) {
    if (distance[i]! <= blend) continue;
    const p = i * 4;
    if (corrected[p] !== tone[0]![rgba[p]!] || corrected[p + 1] !== tone[1]![rgba[p + 1]!] || corrected[p + 2] !== tone[2]![rgba[p + 2]!]) changed++;
  }
  return changed;
}
