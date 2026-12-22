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
    smoothAlong(feature, scratch, width, height, 1, width);
    [feature, scratch] = [scratch, feature];
    smoothAlong(feature, scratch, height, width, width, 1);
    [feature, scratch] = [scratch, feature];
  }
  return { width, height, sourceWidth, sourceHeight, cell, feature, mean, grain: grainOf(feature, width, height) };
}

function labFeatures(mean: Float32Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(mean.length);
  for (let at = 0; at < mean.length; at += 4) {
    const alpha = mean[at + 3]!;
    // A clear cell has no color of its own; opacity alone separates it.
    if (alpha < 1) continue;
    const scale = 255 / alpha;
    const r = LINEAR[Math.min(255, Math.round(mean[at]! * scale))]!;
    const g = LINEAR[Math.min(255, Math.round(mean[at + 1]! * scale))]!;
    const b = LINEAR[Math.min(255, Math.round(mean[at + 2]! * scale))]!;
    const x = labCurve((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = labCurve(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = labCurve((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    out[at] = 116 * y - 16; out[at + 1] = 500 * (x - y); out[at + 2] = 200 * (y - z); out[at + 3] = alpha / 255 * OPACITY_WEIGHT;
  }
  return out;
}

/** One pass of a five-tap average that skips over edges, along lines of `length` cells `step` apart. */
function smoothAlong(from: Float32Array, to: Float32Array, length: number, lines: number, step: number, lineStep: number): void {
  for (let line = 0; line < lines; line += 1) {
    const start = line * lineStep;
    for (let i = 0; i < length; i += 1) {
      const at = (start + i * step) * 4;
      const l = from[at]!, a = from[at + 1]!, b = from[at + 2]!, o = from[at + 3]!;
      let sum = 1, sl = l, sa = a, sb = b, so = o;
      for (let tap = -2; tap <= 2; tap += 1) {
        if (tap === 0 || i + tap < 0 || i + tap >= length) continue;
        const other = at + tap * step * 4;
        const dl = from[other]! - l, da = from[other + 1]! - a, db = from[other + 2]! - b, dO = from[other + 3]! - o;
        const weight = 1 / (1 + (dl * dl + da * da + db * db + dO * dO) / 24) ** 2;
        sum += weight; sl += from[other]! * weight; sa += from[other + 1]! * weight; sb += from[other + 2]! * weight; so += from[other + 3]! * weight;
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

interface CellWindow { readonly left: number; readonly top: number; readonly w: number; readonly h: number }

/** How far inside each cell is, and the mean color on either side of the edge for the cells near it. */
function edgeSides({ width, height, mean }: QuickSelectMap, cells: Uint8Array, { left, top, w, h }: CellWindow): { readonly soft: Float32Array; readonly sides: Float32Array } {
  const inside = (x: number, y: number) => cells[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))]!;
  // A 5 by 5 average: 0 and 1 are clear of the edge, and a half is on it.
  const soft = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) sum += inside(left + x + dx, top + y + dy);
      soft[y * w + x] = sum / 25;
    }
  }
  // The mean color on each side of the edge near a cell: opaque side color, clear side color, and how far to trust them.
  const sides = new Float32Array(w * h * 9);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const level = soft[y * w + x]!;
      if (level <= 0 || level >= 1) continue;
      const slot = (y * w + x) * 9;
      let ins = 0, outs = 0;
      for (let ny = Math.max(0, y - SIDE_REACH); ny <= Math.min(h - 1, y + SIDE_REACH); ny += 1) {
        for (let nx = Math.max(0, x - SIDE_REACH); nx <= Math.min(w - 1, x + SIDE_REACH); nx += 1) {
          const there = soft[ny * w + nx]!;
          const claimed = there > 0.85, clear = there < 0.15;
          if (!claimed && !clear) continue;
          const at = ((top + ny) * width + left + nx) * 4, into = claimed ? slot : slot + 4;
          for (let channel = 0; channel < 4; channel += 1) sides[into + channel] = sides[into + channel]! + mean[at + channel]!;
          if (claimed) ins += 1; else outs += 1;
        }
      }
      if (ins === 0 || outs === 0) continue;
      let apart = 0;
      for (let channel = 0; channel < 4; channel += 1) {
        sides[slot + channel] = sides[slot + channel]! / ins;
        sides[slot + 4 + channel] = sides[slot + 4 + channel]! / outs;
        apart += (sides[slot + channel]! - sides[slot + 4 + channel]!) ** 2;
      }
      sides[slot + 8] = Math.min(1, Math.max(0, (Math.sqrt(apart) - EDGE_FAINT) / (EDGE_CLEAR - EDGE_FAINT)));
    }
  }
  return { soft, sides };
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

/** The flood stops where a soft edge begins; this walks the mask's edge on to the middle of it. A crisp edge stays put. */
function settleEdge(map: QuickSelectMap, data: Uint8Array, area: CellArea): void {
  const { width, height, mean } = map;
  for (let pass = 0; pass < SETTLE_PASSES; pass += 1) {
    const window = { left: area.left, top: area.top, w: area.right - area.left + 1, h: area.bottom - area.top + 1 };
    const { soft, sides } = edgeSides(map, data, window);
    let moved = 0;
    for (let y = 0; y < window.h; y += 1) {
      for (let x = 0; x < window.w; x += 1) {
        const index = y * window.w + x;
        if (soft[index]! <= 0 || soft[index]! >= 1 || sides[index * 9 + 8]! < 1) continue;
        const at = (window.top + y) * width + window.left + x;
        const next = placeBetween(mean, at * 4, sides, index * 9) > 0.5 ? 1 : 0;
        if (data[at] !== next) { data[at] = next; moved += 1; }
      }
    }
    if (moved === 0) return;
    area.left = Math.max(0, area.left - 2); area.top = Math.max(0, area.top - 2);
    area.right = Math.min(width - 1, area.right + 2); area.bottom = Math.min(height - 1, area.bottom + 2);
  }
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
  const { soft, sides } = edgeSides(map, cells, { left, top, w, h });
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
          const believed = weight * sides[index * 9 + 8]!;
          if (believed <= 0) continue;
          trust += believed;
          for (let channel = 0; channel < 8; channel += 1) mix[channel] = mix[channel]! + sides[index * 9 + channel]! * believed;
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
