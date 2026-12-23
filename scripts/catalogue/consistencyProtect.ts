// Which pixels whitening the backdrop must leave alone. Everything is product unless it is shown to be backdrop: a pale
// label, a glass box or a gray part looks like backdrop by color, but the backdrop cannot reach it over smooth steps.
import { srgbToLinearChannel } from '@/lib/color/color';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { chamferDistance, type JudgedBackdrop } from './backdropPatches';
import type { PlainSweepAnalysis } from './consistency';

/** Cells the judged backdrop may still grow towards the product's outline: the blur of the outline itself. */
const OUTLINE_CELLS = 4;
/** Width of the blend at the product's edge, in cells. */
const EDGE_BLEND = 2;
/** Where the product stands out by this many sRGB steps, a pixel under half of that is still backdrop, for this many cells. */
const CLEAR_EDGE = 60, CLEAR_EDGE_CELLS = 3;
/**
 * On a backdrop this white, whitening by up to `QUIET_MOVE` steps this near the product gains nothing a person sees, and
 * those pixels may be a white product that the backdrop's color cannot tell apart.
 */
const WHITE_BACKDROP = 253, QUIET_MOVE = 3, QUIET_CELLS = 24;
/** Damage is judged this many cells inside the product, past any fringe of its outline. */
const DEEP_CELLS = 5;
/** Steps of change a pixel may show before it counts as moved, and moved cells that are still noise. */
const MOVED_MIN = 4, MOVED_CELLS = 16;
/**
 * An opening shows the backdrop's own color through the product. White lettering and highlights are brighter, tinted or
 * uneven; these limits, in sRGB steps, part the two on 122 real photos with separate outlines.
 */
const OPENING_OFF = 2.5, OPENING_TINT = 2.5, OPENING_SPREAD = 2.2, OPENING_STEP = 5, OPENING_CELLS = 25;
/** An enclosed opening may also lie in even shade: this much darker in every channel alike. */
const OPENING_SHADE = 12;
/** A cast shadow darkens every channel alike and has no outline steeper than this, in sRGB steps a cell. */
const SHADOW_LIGHT_MIN = 0.3, SHADOW_LIGHT_MAX = 1.02, SHADOW_TINT = 0.09, SHADOW_STEP = 8;
/** A shadow leans on something larger than itself; a gray product that merely has soft edges does not. */
const SHADOW_CONTACT = 0.15;

export interface ProductGuard {
  /** Share of the source's own pixel, 0–255; 255 is product that may not move at all. */
  readonly keep: Uint8Array;
  readonly k: number;
  /** Product far enough inside its outline to judge damage on. */
  readonly deep: Uint8Array;
  /** Pixels near the product on a white backdrop, where a change too small to see is not made. */
  readonly quiet: Uint8Array | null;
}

const toLinear = Float64Array.from({ length: 256 }, (_, v) => srgbToLinearChannel(v / 255));

/** Joins the cells `mask` marks into areas; `visit` gets the cells and how many of them there are. */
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

/** Distance in cells to the nearest cell with `value`. */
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

/** How far the most different cell within the outline's reach stands off the field, in sRGB steps. */
function contrastNear({ w, h, soft, field }: JudgedBackdrop): Uint8Array {
  const own = new Uint8Array(w * h), rows = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let j = 0; j < own.length; j++) for (let c = 0; c < 3; c++) own[j] = Math.max(own[j]!, Math.min(255, Math.abs(soft[j * 3 + c]! - field[j * 3 + c]!)));
  for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) for (let d = -Math.min(OUTLINE_CELLS, x); d <= Math.min(OUTLINE_CELLS, w - 1 - x); d++) rows[j] = Math.max(rows[j]!, own[j + d]!);
  for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) for (let d = -Math.min(OUTLINE_CELLS, y); d <= Math.min(OUTLINE_CELLS, h - 1 - y); d++) out[j] = Math.max(out[j]!, rows[j + d * w]!);
  return out;
}

const PRODUCT = 0, FREE = 1, SHADOW = 2;

/** Sorts the judged cells into product, backdrop, and shadow too firm for the backdrop's smooth growth. */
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
    // The backdrop does not enter a gap this narrow, as between two legs; a wider area it stopped at is a pale product.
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
  let state: Uint8Array | null = null, share: Uint8Array | null = null, quiet: Uint8Array | null = null, w = width, h = height;
  const cellOf = (i: number): number => { const x = i % width; return Math.min(h - 1, Math.floor((i - x) / width / k)) * w + Math.min(w - 1, Math.floor(x / k)); };
  if (judged) {
    ({ w, h } = judged);
    state = sortCells(judged);
    const toFree = distanceTo(state, FREE, w, h), toProduct = distanceTo(state, PRODUCT, w, h);
    if (Math.min(...sweep.borderRgb) >= WHITE_BACKDROP) {
      quiet = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (toProduct[cellOf(i)]! <= QUIET_CELLS) quiet[i] = 1;
    }
    // A firm shadow turns from cleaned backdrop at its foot to the photo's own tone at the product: no seam, and a gray
    // part taken for shadow keeps most of its tone.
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
  const deep = new Uint8Array(n), deepAt = Math.min(255, 3 * DEEP_CELLS * k);
  for (let i = 0; i < n; i++) if (distance[i]! >= deepAt) deep[i] = 1;
  for (let i = 0; i < n; i++) keep[i] = share && distance[i] ? Math.min(curve[distance[i]!]!, share[cellOf(i)]!) : curve[distance[i]!]!;
  return { keep, k, quiet, deep };
}

/**
 * Gives product that `corrected` lightened its own tone back. Only damage well inside the product counts, so a photo without
 * any keeps every byte; around such an area the product already holds its own tone, so no seam appears.
 */
export function restoreDamaged(rgba: Uint8Array, tone: readonly Uint8Array[], corrected: Uint8Array, alpha: Uint8Array, width: number, height: number, { keep, deep, k }: ProductGuard): void {
  const n = width * height, lighter = new Uint8Array(n);
  let any = 0;
  for (let i = 0; i < n; i++) if (keep[i] && alpha[i]) {
    const p = i * 4, most = Math.max(corrected[p]! - tone[0]![rgba[p]!]!, corrected[p + 1]! - tone[1]![rgba[p + 1]!]!, corrected[p + 2]! - tone[2]![rgba[p + 2]!]!);
    if (most > 0) lighter[i] = 1;
    if (most > MOVED_MIN && deep[i] && keep[i] === 255) { lighter[i] = 2; any++; }
  }
  if (any <= MOVED_CELLS * k * k) return;
  // One clear area makes the photo a damaged one; then its smaller areas, such as single letters, are restored as well.
  const found: { pixels: Int32Array; damaged: number }[] = [];
  areas(lighter, width, height, (pixels, count) => {
    let damaged = 0;
    for (let s = 0; s < count; s++) if (lighter[pixels[s]!] === 2) damaged++;
    if (damaged) found.push({ pixels: pixels.slice(0, count), damaged });
  });
  if (!found.some(area => area.damaged > MOVED_CELLS * k * k)) return;
  for (const { pixels } of found) for (const i of pixels) blendOwn(rgba, tone, corrected, i, keep[i]! / 255);
}

function blendOwn(rgba: Uint8Array, tone: readonly Uint8Array[], corrected: Uint8Array, i: number, share: number): void {
  for (let c = 0, p = i * 4; c < 3; c++, p++) corrected[p] = Math.round(corrected[p]! + (tone[c]![rgba[p]!]! - corrected[p]!) * share);
}

/** Gives the whole product its own tone. */
export function keepProduct(rgba: Uint8Array, tone: readonly Uint8Array[], corrected: Uint8Array, alpha: Uint8Array, { keep, quiet }: ProductGuard): void {
  for (let i = 0; i < keep.length; i++) {
    if (!alpha[i]) continue;
    let share = keep[i]! / 255;
    if (quiet?.[i] && [0, 1, 2].every(c => Math.abs(corrected[i * 4 + c]! - tone[c]![rgba[i * 4 + c]!]!) <= QUIET_MOVE)) share = 1;
    if (share) blendOwn(rgba, tone, corrected, i, share);
  }
}

/** Pixels inside the product's outline, past the edge blend, that `corrected` holds in another tone: openings, firm shadows, or product taken for them. */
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
