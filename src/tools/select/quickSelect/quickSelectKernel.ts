import type { SelectionBounds } from '@/model/Selection';

/**
 * Quick Selection: a painted stroke grows to the edges of the thing under it.
 *
 * The picture is averaged down once to a working map and lightly smoothed. Each dab then runs a shortest-path flood
 * from the brush's center, where a path pays for every color step it crosses, for color unlike anything the stroke has
 * touched, and a little for distance beyond the ring. Costs only ever fall during a stroke, so a drag does the new work
 * alone. The edge itself is settled at full size on release (`refineQuickSelectMask`).
 */

export interface QuickSelectPixels {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB bytes, top row first. */
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface QuickSelectMap {
  readonly width: number;
  readonly height: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  /** Source pixels per map cell along each side. */
  readonly cell: number;
  /** Smoothed L*, a*, b* and scaled opacity, four values a cell. */
  readonly feature: Float32Array;
  /** Mean premultiplied sRGB and opacity, 0 to 255, four values a cell. */
  readonly mean: Float32Array;
  /** Color steps up to this are grain, and free to cross. */
  readonly grain: number;
}

const MAP_LONG_SIDE = 1200;
const OPACITY_WEIGHT = 60;
const GRAIN_MIN = 0.6;
const GRAIN_MAX = 3;
/** A color step this far over the grain ends a path on its own, in ΔE. */
const EDGE_STEP = 12;
const MODEL_COLORS = 10;
/** A stroke color this close to one it already knows is the same color. */
const MODEL_MERGE = 6;
/** Colors this close to the stroke's cost nothing; past it each cell costs more. */
const MODEL_FREE = 8;
const MODEL_FALLOFF = 20;
const MODEL_COST = 0.15;
const BUCKETS = 128;
/** A cheaper path must be this much cheaper to be followed again. */
const WORTH_IT = 1 / 48;
const UNREACHED = 2;

/** Working cells beyond the ring that a dab may still claim on even color. */
function reachBeyondRing(radius: number): number {
  return 32 + radius * 6;
}

const LINEAR = new Float32Array(256);
for (let value = 0; value < 256; value += 1) {
  const c = value / 255;
  LINEAR[value] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const labCurve = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

export function buildQuickSelectMap({ width: sourceWidth, height: sourceHeight, data }: QuickSelectPixels): QuickSelectMap {
  const cell = Math.max(1, Math.ceil(Math.max(sourceWidth, sourceHeight) / MAP_LONG_SIDE));
  const width = Math.ceil(sourceWidth / cell), height = Math.ceil(sourceHeight / cell);
  const mean = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const y0 = y * cell, y1 = Math.min(sourceHeight, y0 + cell);
    for (let x = 0; x < width; x += 1) {
      const x0 = x * cell, x1 = Math.min(sourceWidth, x0 + cell);
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let at = (sy * sourceWidth + x0) * 4, end = (sy * sourceWidth + x1) * 4; at < end; at += 4) {
          const alpha = data[at + 3]!;
          r += data[at]! * alpha; g += data[at + 1]! * alpha; b += data[at + 2]! * alpha; a += alpha;
        }
      }
      const count = (x1 - x0) * (y1 - y0), out = (y * width + x) * 4;
      mean[out] = r / (count * 255); mean[out + 1] = g / (count * 255); mean[out + 2] = b / (count * 255); mean[out + 3] = a / count;
    }
  }
  let feature = labFeatures(mean);
  let scratch = new Float32Array(feature.length);
  for (let pass = 0; pass < 2; pass += 1) {
    smoothAlong(feature, scratch, width, height, false);
    [feature, scratch] = [scratch, feature];
    smoothAlong(feature, scratch, width, height, true);
    [feature, scratch] = [scratch, feature];
  }
  return { width, height, sourceWidth, sourceHeight, cell, feature, mean, grain: grainOf(feature, width, height) };
}

/** Photos repeat their colors, so converted ones are kept, by the low bits of the color. */
const COLOR_SLOTS = 1 << 15;

function labFeatures(mean: Float32Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(mean.length);
  const known = new Int32Array(COLOR_SLOTS).fill(-1), lab = new Float32Array(COLOR_SLOTS * 3);
  for (let at = 0; at < mean.length; at += 4) {
    const alpha = mean[at + 3]!;
    // A clear cell has no color of its own; opacity alone separates it.
    if (alpha < 1) continue;
    const scale = 255 / alpha;
    const red = Math.min(255, Math.round(mean[at]! * scale));
    const green = Math.min(255, Math.round(mean[at + 1]! * scale));
    const blue = Math.min(255, Math.round(mean[at + 2]! * scale));
    const color = red << 16 | green << 8 | blue;
    const slot = (red << 10 ^ green << 5 ^ blue) & (COLOR_SLOTS - 1);
    if (known[slot] !== color) {
      known[slot] = color;
      const r = LINEAR[red]!, g = LINEAR[green]!, b = LINEAR[blue]!;
      const x = labCurve((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
      const y = labCurve(0.2126 * r + 0.7152 * g + 0.0722 * b);
      const z = labCurve((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
      lab[slot * 3] = 116 * y - 16; lab[slot * 3 + 1] = 500 * (x - y); lab[slot * 3 + 2] = 200 * (y - z);
    }
    out[at] = lab[slot * 3]!; out[at + 1] = lab[slot * 3 + 1]!; out[at + 2] = lab[slot * 3 + 2]!; out[at + 3] = alpha / 255 * OPACITY_WEIGHT;
  }
  return out;
}

/** One pass of a five-tap average that skips over edges, along rows or down columns. Either way it reads row by row. */
function smoothAlong(from: Float32Array, to: Float32Array, width: number, height: number, down: boolean): void {
  const step = (down ? width : 1) * 4, length = down ? height : width;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4, i = down ? y : x;
      const l = from[at]!, a = from[at + 1]!, b = from[at + 2]!, o = from[at + 3]!;
      let sum = 1, sl = l, sa = a, sb = b, so = o;
      for (let tap = -2; tap <= 2; tap += 1) {
        if (tap === 0 || i + tap < 0 || i + tap >= length) continue;
        const other = at + tap * step;
        const ol = from[other]!, oa = from[other + 1]!, ob = from[other + 2]!, oo = from[other + 3]!;
        const dl = ol - l, da = oa - a, db = ob - b, dO = oo - o;
        const near = 1 + (dl * dl + da * da + db * db + dO * dO) / 24;
        const weight = 1 / (near * near);
        sum += weight; sl += ol * weight; sa += oa * weight; sb += ob * weight; so += oo * weight;
      }
      to[at] = sl / sum; to[at + 1] = sa / sum; to[at + 2] = sb / sum; to[at + 3] = so / sum;
    }
  }
}

function grainOf(feature: Float32Array, width: number, height: number): number {
  if (width < 2) return GRAIN_MIN;
  const stride = Math.max(1, Math.floor(width * height / 20_000));
  const steps: number[] = [];
  for (let at = 0; at < width * height; at += stride) {
    if (at % width === width - 1) continue;
    steps.push(colorDistance(feature, at * 4, (at + 1) * 4));
  }
  steps.sort((a, b) => a - b);
  return Math.min(GRAIN_MAX, Math.max(GRAIN_MIN, (steps[steps.length >> 1] ?? 0) * 2.5));
}

function colorDistance(feature: Float32Array, a: number, b: number): number {
  const l = feature[a]! - feature[b]!, u = feature[a + 1]! - feature[b + 1]!, v = feature[a + 2]! - feature[b + 2]!, o = feature[a + 3]! - feature[b + 3]!;
  return Math.sqrt(l * l + u * u + v * v + o * o);
}

interface CellArea { left: number; top: number; right: number; bottom: number }

export class QuickSelectStroke {
  readonly #map: QuickSelectMap;

  readonly #cost: Float32Array;

  readonly #unlike: Float32Array;

  readonly #unlikeAt: Uint8Array;

  readonly #queue: number[][] = Array.from({ length: BUCKETS }, () => []);

  readonly #model: number[] = [];

  readonly #modelWeight: number[] = [];

  #modelVersion = 1;

  #largestRadius = 1;

  #left: number;

  #top: number;

  #right = -1;

  #bottom = -1;

  constructor(map: QuickSelectMap) {
    this.#map = map;
    this.#cost = new Float32Array(map.width * map.height).fill(UNREACHED);
    this.#unlike = new Float32Array(map.width * map.height);
    this.#unlikeAt = new Uint8Array(map.width * map.height);
    this.#left = map.width;
    this.#top = map.height;
  }

  /** One press of the brush, in source pixels. A center off the picture does nothing. */
  dab(x: number, y: number, radius: number): void {
    const { width, height, cell } = this.#map;
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return;
    const r = Math.max(0.5, radius / cell);
    this.#largestRadius = Math.max(this.#largestRadius, r);
    const center = cy * width + cx;
    this.#learn(center);
    this.#cost[center] = 0;
    this.#queue[0]!.push(center);
    // First the middle of the ring alone, so the stroke knows the thing's own colors before it looks further out.
    const inner = Math.max(1, r * 0.5);
    this.#spread(cx, cy, r, inner);
    const reach = Math.ceil(inner), stride = Math.max(1, Math.floor(inner / 3));
    for (let dy = -reach; dy <= reach; dy += 1) {
      for (let dx = -reach; dx <= reach; dx += 1) {
        const px = cx + dx, py = cy + dy;
        if (dx * dx + dy * dy > inner * inner || px < 0 || py < 0 || px >= width || py >= height) continue;
        const at = py * width + px, cost = this.#cost[at]!;
        if (cost >= 1) continue;
        if (cost < 0.3 && dx % stride === 0 && dy % stride === 0) this.#learn(at);
        this.#queue[Math.floor(cost * BUCKETS)]!.push(at);
      }
    }
    this.#spread(cx, cy, r, Infinity);
  }

  #learn(at: number): void {
    const { feature } = this.#map;
    const l = feature[at * 4]!, a = feature[at * 4 + 1]!, b = feature[at * 4 + 2]!, o = feature[at * 4 + 3]!;
    let nearest = -1, best = Infinity;
    for (let index = 0; index < this.#modelWeight.length; index += 1) {
      const dl = this.#model[index * 4]! - l, da = this.#model[index * 4 + 1]! - a, db = this.#model[index * 4 + 2]! - b, dO = this.#model[index * 4 + 3]! - o;
      const distance = dl * dl + da * da + db * db + dO * dO;
      if (distance < best) { best = distance; nearest = index; }
    }
    if (nearest < 0 || (best > MODEL_MERGE * MODEL_MERGE && this.#modelWeight.length < MODEL_COLORS)) {
      this.#model.push(l, a, b, o);
      this.#modelWeight.push(1);
      this.#modelVersion = this.#modelVersion % 255 + 1;
      return;
    }
    const weight = Math.min(64, this.#modelWeight[nearest]! + 1);
    this.#modelWeight[nearest] = weight;
    [l, a, b, o].forEach((value, channel) => {
      const slot = nearest * 4 + channel;
      this.#model[slot] = this.#model[slot]! + (value - this.#model[slot]!) / weight;
    });
  }

  /** What a cell pays for looking like nothing under the stroke. */
  #unlikeness(at: number): number {
    if (this.#unlikeAt[at] === this.#modelVersion) return this.#unlike[at]!;
    const { feature } = this.#map;
    const l = feature[at * 4]!, a = feature[at * 4 + 1]!, b = feature[at * 4 + 2]!, o = feature[at * 4 + 3]!;
    let best = Infinity;
    for (let slot = 0; slot < this.#model.length; slot += 4) {
      const dl = this.#model[slot]! - l, da = this.#model[slot + 1]! - a, db = this.#model[slot + 2]! - b, dO = this.#model[slot + 3]! - o;
      best = Math.min(best, dl * dl + da * da + db * db + dO * dO);
    }
    const over = (Math.sqrt(best) - MODEL_FREE) / MODEL_FALLOFF;
    const cost = over <= 0 ? 0 : MODEL_COST * Math.min(3, over);
    this.#unlike[at] = cost;
    this.#unlikeAt[at] = this.#modelVersion;
    return cost;
  }

  #spread(cx: number, cy: number, radius: number, limit: number): void {
    const { width, height, feature, grain } = this.#map;
    const cost = this.#cost, queue = this.#queue;
    const step = 1 / reachBeyondRing(radius);
    const ring = radius * radius, wall = limit * limit;
    for (let bucket = 0; bucket < BUCKETS; bucket += 1) {
      const cells = queue[bucket]!;
      for (let index = 0; index < cells.length; index += 1) {
        const at = cells[index]!, paid = cost[at]!;
        // A cheaper path reached it since; that entry did this work.
        if (Math.floor(paid * BUCKETS) !== bucket) continue;
        const x = at % width, y = (at - x) / width;
        if (x < this.#left) this.#left = x;
        if (x > this.#right) this.#right = x;
        if (y < this.#top) this.#top = y;
        if (y > this.#bottom) this.#bottom = y;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx;
            if ((dx === 0 && dy === 0) || nx < 0 || nx >= width) continue;
            const next = ny * width + nx, known = cost[next]!;
            if (known <= paid + WORTH_IT) continue;
            const fromCenter = (nx - cx) * (nx - cx) + (ny - cy) * (ny - cy);
            if (fromCenter > wall) continue;
            const edge = colorDistance(feature, at * 4, next * 4) - grain;
            const total = paid
              + (edge > 0 ? edge / EDGE_STEP : 0)
              + (fromCenter <= ring ? 0 : dx !== 0 && dy !== 0 ? step * Math.SQRT2 : step)
              + this.#unlikeness(next);
            if (total >= 1 || total >= known - WORTH_IT) continue;
            cost[next] = total;
            queue[Math.floor(total * BUCKETS)]!.push(next);
          }
        }
      }
      cells.length = 0;
    }
  }

  /**
   * The cells the stroke has claimed: stray cells settled by their neighbors, specks inside it filled. `released` also
   * walks the edge on to the middle of a soft one, which is too much work for every frame of a drag.
   */
  mask(released = false): { readonly data: Uint8Array; readonly bounds: SelectionBounds | null } {
    const { width, height } = this.#map;
    const data = new Uint8Array(width * height);
    if (this.#right < 0) return { data, bounds: null };
    const area = {
      left: Math.max(0, this.#left - 3), right: Math.min(width - 1, this.#right + 3),
      top: Math.max(0, this.#top - 3), bottom: Math.min(height - 1, this.#bottom + 3),
    };
    for (let y = area.top; y <= area.bottom; y += 1) {
      for (let at = y * width + area.left, end = y * width + area.right; at <= end; at += 1) data[at] = this.#cost[at]! < 1 ? 1 : 0;
    }
    settleStrays(data, width, height, area);
    fillSpecks(data, width, area, Math.max(24, this.#largestRadius * this.#largestRadius));
    if (released) {
      settleEdge(this.#map, data, area);
      settleStrays(data, width, height, area);
    }
    const { left, top, right, bottom } = area;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        if (data[y * width + x] === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return { data, bounds: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
  }
}

/** Fills gaps of up to `most` cells that the mask closes round. A gap that reaches the window's own edge is outside. */
function fillSpecks(data: Uint8Array, width: number, area: CellArea, most: number): void {
  const w = area.right - area.left + 1, h = area.bottom - area.top + 1;
  const seen = new Uint8Array(w * h);
  const line = new Int32Array(w * h);
  for (let start = 0; start < w * h; start += 1) {
    if (seen[start] === 1) continue;
    const first = (area.top + Math.floor(start / w)) * width + area.left + start % w;
    if (data[first] === 1) continue;
    let open = false, head = 0, tail = 0;
    const visit = (index: number, at: number) => {
      if (seen[index] === 1 || data[at] === 1) return;
      seen[index] = 1;
      line[tail] = index;
      tail += 1;
    };
    visit(start, first);
    while (head < tail) {
      const index = line[head]!;
      head += 1;
      const x = index % w, y = (index - x) / w;
      const at = (area.top + y) * width + area.left + x;
      if (x > 0) visit(index - 1, at - 1); else open = true;
      if (x < w - 1) visit(index + 1, at + 1); else open = true;
      if (y > 0) visit(index - w, at - width); else open = true;
      if (y < h - 1) visit(index + w, at + width); else open = true;
    }
    if (open || tail > most) continue;
    for (let gap = 0; gap < tail; gap += 1) {
      const index = line[gap]!, x = index % w;
      data[(area.top + (index - x) / w) * width + area.left + x] = 1;
    }
  }
}

/** Colors this far apart across an edge, in 8-bit steps, place it exactly; closer than `EDGE_FAINT` they say nothing. */
const EDGE_CLEAR = 36;
const EDGE_FAINT = 14;
const SIDE_REACH = 6;
const SETTLE_PASSES = 10;

/** Claimed cells in the 5 by 5 around a cell: none or all of them is clear of the edge, and half is on it. */
const ALL_AROUND = 25;
const MOSTLY_IN = 22;
const MOSTLY_OUT = 3;
/** Values `sideColors` writes: the inside color, the outside color, and how far to trust them. */
const SIDES = 9;

/** Counts the claimed cells around every cell of `area`, repeating the picture's border past it. */
function countAround(cells: Uint8Array, width: number, height: number, area: CellArea): Uint8Array {
  const around = new Uint8Array(width * height);
  const { left, right } = area, w = right - left + 1;
  const rows = area.bottom - area.top + 5;
  // Sums along rows, then down columns.
  const across = new Uint8Array(w * rows);
  const column = (x: number) => Math.min(width - 1, Math.max(0, x));
  for (let y = 0; y < rows; y += 1) {
    const from = Math.min(height - 1, Math.max(0, area.top + y - 2)) * width, into = y * w;
    let sum = 0;
    for (let dx = -2; dx <= 2; dx += 1) sum += cells[from + column(left + dx)]!;
    across[into] = sum;
    for (let x = 1; x < w; x += 1) {
      sum += cells[from + column(left + x + 2)]! - cells[from + column(left + x - 3)]!;
      across[into + x] = sum;
    }
  }
  for (let y = area.top; y <= area.bottom; y += 1) {
    const from = (y - area.top) * w, into = y * width + left;
    for (let x = 0; x < w; x += 1) {
      const at = from + x;
      around[into + x] = across[at]! + across[at + w]! + across[at + 2 * w]! + across[at + 3 * w]! + across[at + 4 * w]!;
    }
  }
  return around;
}

/** The mean color on each side of the edge near a cell, from the cells of `area` that are clear of it, and how far to trust them. */
function sideColors({ width, mean }: QuickSelectMap, around: Uint8Array, area: CellArea, x: number, y: number, into: Float32Array, slot: number): void {
  let ins = 0, outs = 0;
  into.fill(0, slot, slot + SIDES);
  const x0 = Math.max(area.left, x - SIDE_REACH), x1 = Math.min(area.right, x + SIDE_REACH);
  const y0 = Math.max(area.top, y - SIDE_REACH), y1 = Math.min(area.bottom, y + SIDE_REACH);
  for (let ny = y0; ny <= y1; ny += 1) {
    for (let cell = ny * width + x0, end = ny * width + x1; cell <= end; cell += 1) {
      const count = around[cell]!;
      if (count > MOSTLY_OUT && count < MOSTLY_IN) continue;
      const at = cell * 4;
      let side = slot + 4;
      if (count >= MOSTLY_IN) { side = slot; ins += 1; } else outs += 1;
      into[side] = into[side]! + mean[at]!; into[side + 1] = into[side + 1]! + mean[at + 1]!;
      into[side + 2] = into[side + 2]! + mean[at + 2]!; into[side + 3] = into[side + 3]! + mean[at + 3]!;
    }
  }
  if (ins === 0 || outs === 0) return;
  let apart = 0;
  for (let channel = 0; channel < 4; channel += 1) {
    into[slot + channel] = into[slot + channel]! / ins;
    into[slot + 4 + channel] = into[slot + 4 + channel]! / outs;
    apart += (into[slot + channel]! - into[slot + 4 + channel]!) ** 2;
  }
  into[slot + 8] = Math.min(1, Math.max(0, (Math.sqrt(apart) - EDGE_FAINT) / (EDGE_CLEAR - EDGE_FAINT)));
}

/** Where a premultiplied color falls between the outside color (0) and the inside color (1) of an edge. */
function placeBetween(own: ArrayLike<number>, at: number, sides: Float32Array, slot: number): number {
  let along = 0, span = 0;
  for (let channel = 0; channel < 4; channel += 1) {
    const away = sides[slot + 4 + channel]!, across = sides[slot + channel]! - away;
    along += (own[at + channel]! - away) * across;
    span += across * across;
  }
  return along / span;
}

/** For each cell of `area`: how far inside it is, and where in `sides` its colors are. Slot 0 is for cells clear of the edge, and trusts nothing. */
function edgeSides(map: QuickSelectMap, cells: Uint8Array, area: CellArea): { readonly soft: Float32Array; readonly slots: Int32Array; readonly sides: Float32Array } {
  const { left, top, right, bottom } = area, w = right - left + 1, h = bottom - top + 1;
  const around = countAround(cells, map.width, map.height, area);
  const soft = new Float32Array(w * h), slots = new Int32Array(w * h);
  let edges = 0;
  for (let index = 0; index < w * h; index += 1) {
    const x = index % w, count = around[(top + (index - x) / w) * map.width + left + x]!;
    soft[index] = count / ALL_AROUND;
    if (count > 0 && count < ALL_AROUND) slots[index] = (edges += 1) * SIDES;
  }
  const sides = new Float32Array((edges + 1) * SIDES);
  for (let index = 0; index < w * h; index += 1) {
    const slot = slots[index]!, x = index % w;
    if (slot > 0) sideColors(map, around, area, left + x, top + (index - x) / w, sides, slot);
  }
  return { soft, slots, sides };
}

/**
 * The flood stops where a soft edge begins; this walks the mask's edge on to the middle of it. A crisp edge stays put.
 * Each pass judges every cell on the mask as the last pass left it. A cell with nothing new in reach would be judged the
 * same again, so after the first pass only cells near a change, or near a side of the area that moved out, are judged.
 */
function settleEdge(map: QuickSelectMap, data: Uint8Array, area: CellArea): void {
  const { width, height, mean } = map;
  // Cells further out than this have nothing claimed around them yet.
  const around = countAround(data, width, height, {
    left: Math.max(0, area.left - 2), top: Math.max(0, area.top - 2), right: Math.min(width - 1, area.right + 2), bottom: Math.min(height - 1, area.bottom + 2),
  });
  const sides = new Float32Array(SIDES);
  /** The last pass each cell was judged in, and the last its count was renewed for. */
  const judged = new Uint8Array(width * height), counted = new Uint8Array(width * height);
  let changed: number[] = [], pass = 1;
  const judge = (left: number, top: number, right: number, bottom: number) => {
    const x0 = Math.max(area.left, left), x1 = Math.min(area.right, right), y1 = Math.min(area.bottom, bottom);
    for (let y = Math.max(area.top, top); y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const at = y * width + x, count = around[at]!;
        if (count === 0 || count === ALL_AROUND || judged[at] === pass) continue;
        judged[at] = pass;
        sideColors(map, around, area, x, y, sides, 0);
        if (sides[8]! < 1) continue;
        const next = placeBetween(mean, at * 4, sides, 0) > 0.5 ? 1 : 0;
        if (data[at] !== next) { data[at] = next; changed.push(at); }
      }
    }
  };
  judge(area.left, area.top, area.right, area.bottom);
  while (changed.length > 0) {
    const { left, top, right, bottom } = area;
    area.left = Math.max(0, left - 2); area.top = Math.max(0, top - 2);
    area.right = Math.min(width - 1, right + 2); area.bottom = Math.min(height - 1, bottom + 2);
    if (pass === SETTLE_PASSES) return;
    const { renewed, switched } = renewAround(data, around, width, height, changed, counted, pass);
    changed = [];
    pass += 1;
    for (const at of renewed) {
      const x = at % width, y = (at - x) / width;
      judge(x, y, x, y);
    }
    for (const at of switched) {
      const x = at % width, y = (at - x) / width;
      judge(x - SIDE_REACH, y - SIDE_REACH, x + SIDE_REACH, y + SIDE_REACH);
    }
    if (area.left < left) judge(area.left, area.top, left + SIDE_REACH - 1, area.bottom);
    if (area.right > right) judge(right - SIDE_REACH + 1, area.top, area.right, area.bottom);
    if (area.top < top) judge(area.left, area.top, area.right, top + SIDE_REACH - 1);
    if (area.bottom > bottom) judge(area.left, bottom - SIDE_REACH + 1, area.right, area.bottom);
  }
}

/** Which color a cell adds to: the inside, the outside, or neither. */
const sideOf = (count: number): number => (count >= MOSTLY_IN ? 2 : count <= MOSTLY_OUT ? 1 : 0);

/** Counts again around each changed cell: the cells whose count is new, and those of them that now add to another color. */
function renewAround(data: Uint8Array, around: Uint8Array, width: number, height: number, changed: readonly number[], counted: Uint8Array, pass: number): { readonly renewed: number[]; readonly switched: number[] } {
  const renewed: number[] = [], switched: number[] = [];
  for (const cell of changed) {
    const cx = cell % width, cy = (cell - cx) / width;
    for (let y = Math.max(0, cy - 2); y <= Math.min(height - 1, cy + 2); y += 1) {
      for (let x = Math.max(0, cx - 2); x <= Math.min(width - 1, cx + 2); x += 1) {
        const at = y * width + x;
        if (counted[at] === pass) continue;
        counted[at] = pass;
        let count = 0;
        for (let dy = -2; dy <= 2; dy += 1) {
          const row = Math.min(height - 1, Math.max(0, y + dy)) * width;
          for (let dx = -2; dx <= 2; dx += 1) count += data[row + Math.min(width - 1, Math.max(0, x + dx))]!;
        }
        if (around[at] === count) continue;
        if (sideOf(around[at]!) !== sideOf(count)) switched.push(at);
        around[at] = count;
        renewed.push(at);
      }
    }
  }
  return { renewed, switched };
}

function settleStrays(data: Uint8Array, width: number, height: number, area: CellArea): void {
  const before = data.slice();
  for (let y = Math.max(1, area.top); y <= Math.min(height - 2, area.bottom); y += 1) {
    for (let x = Math.max(1, area.left); x <= Math.min(width - 2, area.right); x += 1) {
      const at = y * width + x;
      const around = before[at - width - 1]! + before[at - width]! + before[at - width + 1]! + before[at - 1]!
        + before[at + 1]! + before[at + width - 1]! + before[at + width]! + before[at + width + 1]!;
      if (around >= 5) data[at] = 1;
      else if (around <= 2) data[at] = 0;
    }
  }
}

/**
 * The stroke's mask at full size. Within two cells of its edge each pixel is placed by where its own color falls between
 * the colors on either side, so a crisp edge lands on the pixel and a soft one keeps its softness. Where the two sides
 * look alike (the stroke stopped on even color) the cell edge is drawn smooth instead.
 */
export function refineQuickSelectMask(map: QuickSelectMap, pixels: QuickSelectPixels, cells: Uint8Array, bounds: SelectionBounds | null): Float32Array {
  const { width, height, cell, sourceWidth, sourceHeight } = map;
  const out = new Float32Array(sourceWidth * sourceHeight);
  if (!bounds) return out;
  const left = Math.max(0, bounds.x - 3), right = Math.min(width - 1, bounds.x + bounds.w + 2);
  const top = Math.max(0, bounds.y - 3), bottom = Math.min(height - 1, bounds.y + bounds.h + 2);
  const w = right - left + 1, h = bottom - top + 1;
  const { soft, slots, sides } = edgeSides(map, cells, { left, top, right, bottom });
  const { data } = pixels;
  const mix = new Float32Array(8), own = new Float32Array(4);
  for (let sy = top * cell, endY = Math.min(sourceHeight, (bottom + 1) * cell); sy < endY; sy += 1) {
    const v = (sy + 0.5) / cell - 0.5 - top;
    const y0 = Math.min(h - 1, Math.max(0, Math.floor(v))), y1 = Math.min(h - 1, y0 + 1);
    const fy = Math.min(1, Math.max(0, v - y0));
    let solidFrom = -1;
    for (let cx = 0; cx < w; cx += 1) {
      const x0 = (left + cx) * cell, x1 = Math.min(sourceWidth, x0 + cell);
      const before = Math.max(0, cx - 1), after = Math.min(w - 1, cx + 1);
      const low = Math.min(soft[y0 * w + before]!, soft[y0 * w + cx]!, soft[y0 * w + after]!, soft[y1 * w + before]!, soft[y1 * w + cx]!, soft[y1 * w + after]!);
      if (low >= 1) {
        if (solidFrom < 0) solidFrom = x0;
        if (cx === w - 1) out.fill(1, sy * sourceWidth + solidFrom, sy * sourceWidth + x1);
        continue;
      }
      if (solidFrom >= 0) { out.fill(1, sy * sourceWidth + solidFrom, sy * sourceWidth + x0); solidFrom = -1; }
      const high = Math.max(soft[y0 * w + before]!, soft[y0 * w + cx]!, soft[y0 * w + after]!, soft[y1 * w + before]!, soft[y1 * w + cx]!, soft[y1 * w + after]!);
      if (high <= 0) continue;
      for (let sx = x0; sx < x1; sx += 1) {
        const u = (sx + 0.5) / cell - 0.5 - left;
        const gx = Math.min(w - 1, Math.max(0, Math.floor(u))), gx1 = Math.min(w - 1, gx + 1);
        const fx = Math.min(1, Math.max(0, u - gx));
        const corners = [y0 * w + gx, y0 * w + gx1, y1 * w + gx, y1 * w + gx1];
        const weights = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
        let level = 0, trust = 0;
        mix.fill(0);
        for (let corner = 0; corner < 4; corner += 1) {
          const index = corners[corner]!, weight = weights[corner]!;
          level += soft[index]! * weight;
          const slot = slots[index]!, believed = weight * sides[slot + 8]!;
          if (believed <= 0) continue;
          trust += believed;
          for (let channel = 0; channel < 8; channel += 1) mix[channel] = mix[channel]! + sides[slot + channel]! * believed;
        }
        // One pixel wide at full size, whatever the cell.
        const drawn = Math.min(1, Math.max(0, (level - 0.5) * 5 * cell + 0.5));
        let value = drawn;
        if (trust > 0) {
          const at = (sy * sourceWidth + sx) * 4, alpha = data[at + 3]! / 255;
          own[0] = data[at]! * alpha; own[1] = data[at + 1]! * alpha; own[2] = data[at + 2]! * alpha; own[3] = data[at + 3]!;
          for (let channel = 0; channel < 8; channel += 1) mix[channel] = mix[channel]! / trust;
          const placed = Math.min(1, Math.max(0, (placeBetween(own, 0, mix, 0) - 0.08) / 0.84));
          const middle = 1 - Math.min(1, Math.max(0, (Math.abs(level - 0.5) - 0.3) / 0.15));
          value = drawn + (placed - drawn) * Math.min(1, trust) * middle;
        }
        if (value > 0.004) out[sy * sourceWidth + sx] = value > 0.996 ? 1 : value;
      }
    }
  }
  return out;
}
