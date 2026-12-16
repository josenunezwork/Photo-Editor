/**
 * Full-size texture fill: the pixels behind Content-Aware Fill.
 *
 * Coarse to fine (Wexler 2007, Barnes 2009, Newson 2014). The hole is first completed on a small copy, where a
 * patch spans whole structures; each finer level inherits the offsets and only adjusts them. Two things keep the
 * result from going soft, and both are easy to undo by accident:
 *
 *   - Every level starts by copying source pixels through the inherited offsets. Enlarging the coarser picture
 *     instead hands the next search a blurred target, and a blurred target matches the smoothest source.
 *   - The last level copies one source pixel per hole pixel. Averaging overlapping patches there cancels grain.
 *
 * Copies come from places lit differently, so the seam against the surround and the seams between copied pieces are
 * evened out by one smooth correction (the healing brush's membrane) that leaves the copied detail alone.
 */
import { mulberry32 } from '@/lib/patchMatch';
import { solveByteHealMembrane } from '@/tools/paint/healMembraneMultigrid';

export interface TextureFillImage {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB bytes. Alpha is never read or written. */
  readonly data: Uint8ClampedArray;
}

/** Per-pixel role of the region handed to a fill. */
export const FILL_KNOWN = 0;
export const FILL_HOLE = 1;
/** Neither filled nor looked at: transparent or otherwise meaningless colour. */
export const FILL_IGNORED = 2;

export type FillProgress = (fraction: number) => void;

const HALF = 3;
const PATCH = 2 * HALF + 1;
/** R, G, B and two texture-energy planes. */
const CHANNELS = 5;
/** Coarsest level: the hole is at most this many pixels from its edge, so a patch sees across most of it. */
const COARSEST_DEPTH = 5;
const COARSEST_MIN_EDGE = 20;
const MAX_LEVELS = 9;
/** A level with more patches than this gets the fewest search rounds: the coarser levels already settled it. */
const LARGE_LEVEL = 150_000;
/** Weight of texture energy against colour, and the energy above which an edge is simply "strong". */
const ENERGY_GAIN = 5;
const ENERGY_LIMIT = 12;
/** Largest brightness or colour shift a patch may take to match its place, and the price of taking it. */
const SHIFT_LIMIT = 32;
const SHIFT_PRICE = 0.1;
/** With the lighting taken out: the price of a source lit or coloured differently from the place it goes to. */
const LIGHT_PRICE = 0.08;
/**
 * Where nearly all of the hole's outline sits this close to a smooth surface, the lighting is taken out before
 * matching. Nearly all, because an edge crossing the hole touches only a few percent of its outline.
 */
const EVEN_SURROUND = 18;
/** Colour-and-energy distance from the hole's immediate surround beyond which a source is something else. */
const SURROUND_REACH = 26;

interface Level {
  readonly width: number;
  readonly height: number;
  readonly state: Uint8Array;
  readonly px: Float32Array;
}

interface Match {
  readonly width: number;
  readonly height: number;
  /** Centres of the patches that touch the hole, in raster order. */
  readonly targets: Int32Array;
  /** Source centre per pixel; meaningful on `targets`. */
  readonly source: Int32Array;
  /** Colour shift each source takes to suit its place, three per pixel. */
  readonly shift: Float32Array;
  readonly allowed: Uint8Array;
  /** Smooth lighting on this level's grid, three per pixel, when it was taken out before matching. */
  readonly light: Float32Array | null;
}

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/** City-block distance to the nearest non-hole pixel; the photo's own edge does not count as one. */
function holeDepth(state: Uint8Array, width: number, height: number): Uint16Array {
  const depth = new Uint16Array(width * height);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    if (state[p] !== FILL_HOLE) continue;
    let d = 65534;
    if (x > 0) d = Math.min(d, depth[p - 1]!);
    if (y > 0) d = Math.min(d, depth[p - width]!);
    depth[p] = d + 1;
  }
  for (let y = height - 1, p = width * height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1, p -= 1) {
    if (state[p] !== FILL_HOLE) continue;
    let d = depth[p]! - 1;
    if (x < width - 1) d = Math.min(d, depth[p + 1]!);
    if (y < height - 1) d = Math.min(d, depth[p + width]!);
    depth[p] = d + 1;
  }
  return depth;
}

/** First halving: bytes in, plus the local gradient that becomes the texture-energy planes. */
function halveBytes(image: TextureFillImage, state: Uint8Array): Level {
  const { width, height, data } = image;
  const w = (width + 1) >> 1;
  const h = (height + 1) >> 1;
  const out = new Uint8Array(w * h);
  const px = new Float32Array(w * h * CHANNELS);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let r = 0, g = 0, b = 0, n = 0, gx = 0, nx = 0, gy = 0, ny = 0, hole = false, ignored = false;
    for (let j = 0; j < 2; j += 1) for (let i = 0; i < 2; i += 1) {
      const fx = x * 2 + i;
      const fy = y * 2 + j;
      if (fx >= width || fy >= height) continue;
      const p = fy * width + fx;
      if (state[p] === FILL_HOLE) { hole = true; continue; }
      if (state[p] === FILL_IGNORED) { ignored = true; continue; }
      const k = p * 4;
      r += data[k]!; g += data[k + 1]!; b += data[k + 2]!; n += 1;
      const luma = data[k]! + 2 * data[k + 1]! + data[k + 2]!;
      if (fx + 1 < width && state[p + 1] === FILL_KNOWN) {
        gx += Math.abs(data[k + 4]! + 2 * data[k + 5]! + data[k + 6]! - luma); nx += 1;
      }
      if (fy + 1 < height && state[p + width] === FILL_KNOWN) {
        const d = k + width * 4;
        gy += Math.abs(data[d]! + 2 * data[d + 1]! + data[d + 2]! - luma); ny += 1;
      }
    }
    const q = y * w + x;
    out[q] = hole ? FILL_HOLE : ignored ? FILL_IGNORED : FILL_KNOWN;
    if (n === 0) continue;
    const k = q * CHANNELS;
    px[k] = r / n; px[k + 1] = g / n; px[k + 2] = b / n;
    px[k + 3] = nx > 0 ? Math.min(ENERGY_LIMIT, gx / nx / 4) * ENERGY_GAIN : 0;
    px[k + 4] = ny > 0 ? Math.min(ENERGY_LIMIT, gy / ny / 4) * ENERGY_GAIN : 0;
  }
  return { width: w, height: h, state: out, px };
}

function halve(level: Level): Level {
  const { width, height, state, px } = level;
  const w = (width + 1) >> 1;
  const h = (height + 1) >> 1;
  const out = new Uint8Array(w * h);
  const half = new Float32Array(w * h * CHANNELS);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const k = (y * w + x) * CHANNELS;
    let n = 0, hole = false, ignored = false;
    for (let j = 0; j < 2; j += 1) for (let i = 0; i < 2; i += 1) {
      const fx = x * 2 + i;
      const fy = y * 2 + j;
      if (fx >= width || fy >= height) continue;
      const p = fy * width + fx;
      if (state[p] === FILL_HOLE) { hole = true; continue; }
      if (state[p] === FILL_IGNORED) { ignored = true; continue; }
      for (let c = 0; c < CHANNELS; c += 1) half[k + c] = half[k + c]! + px[p * CHANNELS + c]!;
      n += 1;
    }
    out[y * w + x] = hole ? FILL_HOLE : ignored ? FILL_IGNORED : FILL_KNOWN;
    if (n > 1) for (let c = 0; c < CHANNELS; c += 1) half[k + c] = half[k + c]! / n;
  }
  return { width: w, height: h, state: out, px: half };
}

/** Pixels whose patch lies inside the picture and holds only known pixels. */
function cleanCentres(state: Uint8Array, width: number, height: number): Uint8Array {
  const clean = new Uint8Array(width * height);
  if (width < PATCH || height < PATCH) return clean;
  // Two running counts of consecutive clean pixels: along the row, then of clean row-windows down the column.
  const column = new Int32Array(width);
  for (let y = 0; y < height; y += 1) {
    let run = 0;
    for (let x = 0; x < width; x += 1) {
      run = state[y * width + x] === FILL_KNOWN ? run + 1 : 0;
      column[x] = run >= PATCH ? column[x]! + 1 : 0;
      if (column[x]! >= PATCH) clean[(y - HALF) * width + x - HALF] = 1;
    }
  }
  return clean;
}

/** Hole pixels and every pixel whose patch reaches one. */
function patchTargets(state: Uint8Array, width: number, height: number): Int32Array {
  const near = new Uint8Array(width * height);
  const wide = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    let last = -PATCH;
    for (let x = 0; x < width + HALF; x += 1) {
      if (x < width && state[y * width + x] === FILL_HOLE) last = x;
      if (x >= HALF && last >= x - 2 * HALF) wide[y * width + x - HALF] = 1;
    }
  }
  let count = 0;
  const last = new Int32Array(width).fill(-PATCH);
  for (let y = 0; y < height + HALF; y += 1) for (let x = 0; x < width; x += 1) {
    if (y < height && wide[y * width + x]) last[x] = y;
    if (y >= HALF && last[x]! >= y - 2 * HALF) {
      const p = (y - HALF) * width + x;
      if (state[p] !== FILL_IGNORED) { near[p] = 1; count += 1; }
    }
  }
  const list = new Int32Array(count);
  for (let p = 0, n = 0; p < near.length; p += 1) if (near[p]) list[n++] = p;
  return list;
}

/**
 * Sources that resemble what touches the hole. A hole on a backdrop may not be filled with parts of the product
 * standing elsewhere on it; a hole that reaches the product may, because then the product is in its surround.
 */
function surroundSources(level: Level, clean: Uint8Array, depth: Uint16Array): Uint8Array {
  const { width, height, state, px } = level;
  const ring: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x;
    if (state[p] !== FILL_KNOWN) continue;
    let near = false;
    for (let j = -2; j <= 2 && !near; j += 1) for (let i = -2; i <= 2; i += 1) {
      const u = x + i;
      const v = y + j;
      if (u >= 0 && v >= 0 && u < width && v < height && depth[v * width + u]! > 0) { near = true; break; }
    }
    if (near) ring.push(p * CHANNELS);
  }
  const alike = new Uint8Array(width * height);
  const limit = SURROUND_REACH * SURROUND_REACH;
  for (let p = 0; p < alike.length; p += 1) {
    if (state[p] !== FILL_KNOWN) continue;
    const k = p * CHANNELS;
    for (const q of ring) {
      let d = 0;
      for (let c = 0; c < CHANNELS; c += 1) { const e = px[k + c]! - px[q + c]!; d += e * e; }
      if (d <= limit) { alike[p] = 1; break; }
    }
  }
  const allowed = new Uint8Array(width * height);
  let count = 0;
  for (let y = HALF; y < height - HALF; y += 1) for (let x = HALF; x < width - HALF; x += 1) {
    const p = y * width + x;
    if (!clean[p]) continue;
    let other = 0;
    for (let j = -HALF; j <= HALF; j += 1) for (let i = -HALF; i <= HALF; i += 1) {
      if (!alike[p + j * width + i]) other += 1;
    }
    if (other <= 2) { allowed[p] = 1; count += 1; }
  }
  return count >= 24 ? allowed : clean;
}

/**
 * The smooth lighting of a surface with no strong edges at the hole, or null when an edge reaches it. Matching and
 * copying then see only the texture, so a fill follows a gradient instead of importing another spot's brightness.
 * Across an edge a smooth surface is meaningless and would leave a halo, hence the null.
 */
function surroundLight(level: Level, depth: Uint16Array): { light: Float32Array; uneven: Uint8Array } | null {
  const { width, height, state, px } = level;
  const light = new Float64Array(width * height * 3);
  const free = new Uint8Array(width * height);
  const reach = 5;
  const off: number[] = [];
  const uneven = new Uint8Array(width * height);
  const mean = [0, 0, 0];
  let known = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x;
    if (state[p] !== FILL_KNOWN) { free[p] = 1; continue; }
    // A plane fitted to the neighbourhood, read at its centre: a plain mean leans away from the hole on a gradient.
    let near = false, w0 = 0, wx = 0, wy = 0, xx = 0, xy = 0, yy = 0;
    const v0 = [0, 0, 0], vx = [0, 0, 0], vy = [0, 0, 0];
    for (let j = -reach; j <= reach; j += 1) for (let i = -reach; i <= reach; i += 1) {
      const u = x + i, v = y + j;
      if (u < 0 || v < 0 || u >= width || v >= height) continue;
      const q = v * width + u;
      if (depth[q]! > 0 && i * i + j * j <= 4) near = true;
      if (state[q] !== FILL_KNOWN) continue;
      const w = Math.exp(-(i * i + j * j) / 8);
      w0 += w; wx += w * i; wy += w * j; xx += w * i * i; xy += w * i * j; yy += w * j * j;
      for (let c = 0; c < 3; c += 1) {
        const value = w * px[q * CHANNELS + c]!;
        v0[c] = v0[c]! + value; vx[c] = vx[c]! + value * i; vy[c] = vy[c]! + value * j;
      }
    }
    xx += 0.5; yy += 0.5;
    const a = xx * yy - xy * xy, b = xy * wy - wx * yy, d = wx * xy - xx * wy;
    const scale = w0 * a + wx * b + wy * d;
    let luma = 0;
    for (let c = 0; c < 3; c += 1) {
      const value = (v0[c]! * a + vx[c]! * b + vy[c]! * d) / scale;
      light[p * 3 + c] = value;
      mean[c] = mean[c]! + value;
      luma += (c === 1 ? 2 : 1) * (px[p * CHANNELS + c]! - value) / 4;
    }
    known += 1;
    if (near) off.push(Math.abs(luma));
    // A fold or an edge the smooth surface runs through: its leftover would be copied in as a bright or dark streak.
    if (Math.abs(luma) > EVEN_SURROUND) uneven[p] = 1;
  }
  off.sort((a, b) => a - b);
  if (off.length === 0 || off[Math.floor(off.length * 0.97)]! > EVEN_SURROUND) return null;
  for (let p = 0; p < free.length; p += 1) if (free[p]) for (let c = 0; c < 3; c += 1) light[p * 3 + c] = mean[c]! / known;
  solveByteHealMembrane(light, free, width, height);
  // Two plain materials facing each other across the hole also pass the test above, but lighting that ramps far more
  // steeply inside the hole than beside it is an edge the hole is hiding.
  const inner: number[] = [], outer: number[] = [];
  for (let y = 0; y < height - 1; y += 1) for (let x = 0; x < width - 1; x += 1) {
    const p = y * width + x;
    let beside = false;
    if (!free[p]) for (let j = -3; j <= 3 && !beside; j += 1) for (let i = -3; i <= 3; i += 1) {
      const u = x + i, v = y + j;
      if (u >= 0 && v >= 0 && u < width && v < height && free[v * width + u]) { beside = true; break; }
    }
    if (!free[p] && !beside) continue;
    const slope = Math.hypot(light[p * 3 + 4]! - light[p * 3 + 1]!, light[(p + width) * 3 + 1]! - light[p * 3 + 1]!);
    (free[p] ? inner : outer).push(slope);
  }
  const ninth = (list: number[]): number => list.sort((a, b) => a - b)[Math.floor(list.length * 0.9)] ?? 0;
  if (ninth(inner) > 2 * ninth(outer) + 3) return null;
  return { light: Float32Array.from(light), uneven };
}

/** `light` drawn at twice the size, bilinearly. */
function widenLight(light: Float32Array, width: number, height: number, toWidth: number, toHeight: number): Float32Array {
  const out = new Float32Array(toWidth * toHeight * 3);
  for (let y = 0; y < toHeight; y += 1) {
    const gy = clamp(y / 2 - 0.25, 0, height - 1);
    const y0 = gy | 0, y1 = Math.min(y0 + 1, height - 1), fy = gy - y0;
    for (let x = 0; x < toWidth; x += 1) {
      const gx = clamp(x / 2 - 0.25, 0, width - 1);
      const x0 = gx | 0, x1 = Math.min(x0 + 1, width - 1), fx = gx - x0;
      for (let c = 0; c < 3; c += 1) {
        const top = light[(y0 * width + x0) * 3 + c]! * (1 - fx) + light[(y0 * width + x1) * 3 + c]! * fx;
        const low = light[(y1 * width + x0) * 3 + c]! * (1 - fx) + light[(y1 * width + x1) * 3 + c]! * fx;
        out[(y * toWidth + x) * 3 + c] = top * (1 - fy) + low * fy;
      }
    }
  }
  return out;
}

function removeLight(level: Level, light: Float32Array): void {
  const { px } = level;
  for (let p = 0; p * 3 < light.length; p += 1) for (let c = 0; c < 3; c += 1) px[p * CHANNELS + c] = px[p * CHANNELS + c]! - light[p * 3 + c]!;
}

/** Patch comparison and search on one reduced level. */
class LevelSearch {
  readonly targets: Int32Array;
  readonly source: Int32Array;
  readonly sources: Int32Array;
  private readonly shift: Float32Array;
  /** The shift of the last finished `distance`. */
  private readonly last = new Float32Array(3);
  private readonly isTarget: Uint8Array;
  private readonly cost: Float32Array;
  private readonly weight: Float32Array;
  private readonly uses: Uint16Array;
  private readonly usesWidth: number;
  private readonly plain: boolean;
  private repeatPrice = 0;

  constructor(
    private readonly level: Level,
    readonly allowed: Uint8Array,
    depth: Uint16Array,
    private readonly rand: () => number,
    private readonly light: Float32Array | null,
  ) {
    const { width, height, state } = level;
    this.targets = patchTargets(state, width, height);
    this.source = new Int32Array(width * height);
    this.cost = new Float32Array(width * height);
    this.shift = new Float32Array(width * height * 3);
    this.isTarget = new Uint8Array(width * height);
    for (const p of this.targets) this.isTarget[p] = 1;
    const list: number[] = [];
    for (let p = 0; p < allowed.length; p += 1) if (allowed[p]) list.push(p);
    this.sources = Int32Array.from(list);
    // Known pixels are evidence; invented ones count for less the further in they are.
    this.weight = new Float32Array(width * height);
    let ignored = false;
    for (let p = 0; p < state.length; p += 1) {
      if (state[p] === FILL_IGNORED) { ignored = true; continue; }
      this.weight[p] = state[p] === FILL_HOLE ? Math.max(0.2, 0.85 ** depth[p]!) : 1;
    }
    this.plain = !ignored;
    this.usesWidth = (width >> 2) + 1;
    this.uses = new Uint16Array(this.usesWidth * ((height >> 2) + 1));
  }

  /** Mean weighted squared difference after the best small colour shift; Infinity once it cannot beat `cutoff`. */
  private distance(p: number, s: number, cutoff: number, filled: Uint8Array | null): number {
    const { width, height, px } = this.level;
    const { weight, light } = this;
    const x = p % width;
    const y = (p / width) | 0;
    const inside = this.plain && filled === null && x >= HALF && y >= HALF && x < width - HALF && y < height - HALF;
    let total = 0, r1 = 0, g1 = 0, b1 = 0, sum = 0;
    for (let j = -HALF; j <= HALF; j += 1) {
      if (!inside && (y + j < 0 || y + j >= height)) continue;
      const row = p + j * width;
      let a = (row - HALF) * CHANNELS;
      let b = (s + j * width - HALF) * CHANNELS;
      for (let i = -HALF; i <= HALF; i += 1, a += CHANNELS, b += CHANNELS) {
        if (!inside && (x + i < 0 || x + i >= width || (filled !== null && !filled[row + i]))) continue;
        const w = weight[row + i]!;
        const r = px[a]! - px[b]!;
        const g = px[a + 1]! - px[b + 1]!;
        const c = px[a + 2]! - px[b + 2]!;
        const e = px[a + 3]! - px[b + 3]!;
        const f = px[a + 4]! - px[b + 4]!;
        total += w;
        r1 += w * r; g1 += w * g; b1 += w * c;
        sum += w * (r * r + g * g + c * c + e * e + f * f);
      }
      // The spread about the mean only grows with more pixels, so it is a safe lower bound on the final sum.
      if (total > 0 && sum - (r1 * r1 + g1 * g1 + b1 * b1) / total > cutoff * PATCH * PATCH) return Number.POSITIVE_INFINITY;
    }
    if (total <= 0) return Number.POSITIVE_INFINITY;
    if (light) {
      let d = 0;
      for (let c = 0; c < 3; c += 1) { const e = light[p * 3 + c]! - light[s * 3 + c]!; d += e * e; }
      sum += total * LIGHT_PRICE * d;
    }
    const keep = 1 / (total * (1 + SHIFT_PRICE));
    const r = clamp(r1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    const g = clamp(g1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    const b = clamp(b1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    this.last[0] = r; this.last[1] = g; this.last[2] = b;
    return (sum - 2 * (r * r1 + g * g1 + b * b1)) / total + (1 + SHIFT_PRICE) * (r * r + g * g + b * b);
  }

  private cell(s: number): number {
    const { width } = this.level;
    return (((s / width) | 0) >> 2) * this.usesWidth + ((s % width) >> 2);
  }

  /** Price of taking a source whose neighbourhood already supplies more than one copy of itself. */
  private repeats(s: number): number {
    const over = this.uses[this.cell(s)]! / 16 - 1;
    return over > 0 ? this.repeatPrice * Math.min(over, 4) : 0;
  }

  private keepShift(p: number): void {
    this.shift[p * 3] = this.last[0]!; this.shift[p * 3 + 1] = this.last[1]!; this.shift[p * 3 + 2] = this.last[2]!;
  }

  private paint(p: number, s: number): void {
    const px = this.level.px;
    for (let c = 0; c < CHANNELS; c += 1) px[p * CHANNELS + c] = px[s * CHANNELS + c]! + (c < 3 ? this.shift[p * 3 + c]! : 0);
  }

  private assign(p: number, s: number): void {
    const was = this.cell(this.source[p]!);
    const now = this.cell(s);
    this.source[p] = s;
    if (was === now) return;
    this.uses[was] = this.uses[was]! - 1;
    this.uses[now] = this.uses[now]! + 1;
  }

  /** Works inward from the edge, giving each ring the source that best continues what is already there. */
  peel(depth: Uint16Array): void {
    const { width, height, state } = this.level;
    const filled = new Uint8Array(width * height);
    let deepest = 0;
    for (let p = 0; p < filled.length; p += 1) {
      filled[p] = state[p] === FILL_KNOWN ? 1 : 0;
      if (depth[p]! > deepest) deepest = depth[p]!;
    }
    const stride = Math.max(1, Math.floor(this.sources.length / 4000));
    for (let ring = 0; ring <= deepest; ring += 1) {
      const done: number[] = [];
      for (const p of this.targets) {
        if (depth[p] !== ring) continue;
        let best = Number.POSITIVE_INFINITY;
        let from = this.sources[(this.rand() * this.sources.length) | 0]!;
        for (let k = (this.rand() * stride) | 0; k < this.sources.length; k += stride) {
          const s = this.sources[k]!;
          const d = this.distance(p, s, best, filled);
          if (d < best) { best = d; from = s; this.keepShift(p); }
        }
        this.source[p] = from;
        if (ring > 0) {
          this.paint(p, from);
          done.push(p);
        }
      }
      for (const p of done) filled[p] = 1;
    }
    for (const p of this.targets) { const c = this.cell(this.source[p]!); this.uses[c] = this.uses[c]! + 1; }
  }

  /** Starts from the coarser level's offsets, doubled, and copies source pixels through them. */
  inherit(coarse: Match): void {
    const { width, height, state } = this.level;
    for (const p of this.targets) {
      const x = p % width;
      const y = (p / width) | 0;
      const q = Math.min(y >> 1, coarse.height - 1) * coarse.width + Math.min(x >> 1, coarse.width - 1);
      const from = coarse.source[q]!;
      let sx = x + 2 * ((from % coarse.width) - (q % coarse.width));
      let sy = y + 2 * (((from / coarse.width) | 0) - ((q / coarse.width) | 0));
      sx = clamp(sx, HALF, width - 1 - HALF);
      sy = clamp(sy, HALF, height - 1 - HALF);
      let s = sy * width + sx;
      for (let reach = 2; !this.allowed[s] && reach <= 4096; reach *= 2) {
        for (let attempt = 0; attempt < 6 && !this.allowed[s]; attempt += 1) {
          s = clamp(sy + Math.round((this.rand() * 2 - 1) * reach), HALF, height - 1 - HALF) * width
            + clamp(sx + Math.round((this.rand() * 2 - 1) * reach), HALF, width - 1 - HALF);
        }
      }
      if (!this.allowed[s]) s = this.sources[(this.rand() * this.sources.length) | 0]!;
      this.source[p] = s;
      const c = this.cell(s);
      this.uses[c] = this.uses[c]! + 1;
      for (let k = 0; k < 3; k += 1) this.shift[p * 3 + k] = coarse.shift[q * 3 + k]!;
      if (state[p] === FILL_HOLE) this.paint(p, s);
    }
  }

  /** One pass down and one pass up: take a neighbour's offset, or a random one nearby, when it fits better. */
  search(radius: number): void {
    const { width, height } = this.level;
    const { targets, source, cost, allowed, isTarget } = this;
    let sum = 0;
    for (const p of targets) { cost[p] = this.distance(p, source[p]!, Number.POSITIVE_INFINITY, null); this.keepShift(p); sum += cost[p]!; }
    this.repeatPrice = 0.5 * (sum / Math.max(1, targets.length)) + 1;
    for (let pass = 0; pass < 2; pass += 1) {
      const step = pass === 0 ? 1 : -1;
      for (let n = pass === 0 ? 0 : targets.length - 1; n >= 0 && n < targets.length; n += step) {
        const p = targets[n]!;
        let best = source[p]!;
        let bestCost = cost[p]! + this.repeats(best);
        for (let side = 0; side < 2; side += 1) {
          const off = (side === 0 ? 1 : width) * step;
          const q = p - off;
          if (q < 0 || q >= source.length || !isTarget[q]) continue;
          const s = source[q]! + off;
          if (s === best || s < 0 || s >= source.length || !allowed[s]) continue;
          const extra = this.repeats(s);
          const d = this.distance(p, s, bestCost - extra, null);
          if (d + extra < bestCost) { best = s; bestCost = d + extra; cost[p] = d; this.keepShift(p); }
        }
        for (let reach = radius; reach >= 1; reach >>= 1) {
          const sx = clamp((best % width) + Math.round((this.rand() * 2 - 1) * reach), HALF, width - 1 - HALF);
          const sy = clamp(((best / width) | 0) + Math.round((this.rand() * 2 - 1) * reach), HALF, height - 1 - HALF);
          const s = sy * width + sx;
          if (s === best || !allowed[s]) continue;
          const extra = this.repeats(s);
          const d = this.distance(p, s, bestCost - extra, null);
          if (d + extra < bestCost) { best = s; bestCost = d + extra; cost[p] = d; this.keepShift(p); }
        }
        if (best !== source[p]) this.assign(p, best);
      }
    }
  }

  /** Repaints the hole: each pixel is a vote of the patches over it, led by the patch centred on it. */
  vote(sharpness: number): void {
    const { width, height, px, state } = this.level;
    const { targets, source, cost, shift } = this;
    let sum = 0;
    for (const p of targets) sum += Math.min(cost[p]!, 1e6);
    const scale = 1 / (sum / Math.max(1, targets.length) + 1);
    const falloff = new Float32Array(PATCH * PATCH);
    for (let j = -HALF; j <= HALF; j += 1) for (let i = -HALF; i <= HALF; i += 1) {
      falloff[(j + HALF) * PATCH + i + HALF] = Math.exp(-(i * i + j * j) * sharpness);
    }
    const acc = new Float32Array(px.length);
    const weight = new Float32Array(width * height);
    for (const p of targets) {
      const s = source[p]!;
      const x = p % width;
      const y = (p / width) | 0;
      const trust = Math.exp(-cost[p]! * scale) + 1e-4;
      for (let j = -HALF; j <= HALF; j += 1) {
        if (y + j < 0 || y + j >= height) continue;
        for (let i = -HALF; i <= HALF; i += 1) {
          if (x + i < 0 || x + i >= width) continue;
          const t = p + j * width + i;
          if (state[t] !== FILL_HOLE) continue;
          const w = trust * falloff[(j + HALF) * PATCH + i + HALF]!;
          const from = (s + j * width + i) * CHANNELS;
          const to = t * CHANNELS;
          for (let c = 0; c < CHANNELS; c += 1) acc[to + c] = acc[to + c]! + w * (px[from + c]! + (c < 3 ? shift[p * 3 + c]! : 0));
          weight[t] = weight[t]! + w;
        }
      }
    }
    for (const p of targets) {
      if (state[p] !== FILL_HOLE || weight[p]! <= 0) continue;
      for (let c = 0; c < CHANNELS; c += 1) px[p * CHANNELS + c] = acc[p * CHANNELS + c]! / weight[p]!;
    }
  }

  result(): Match {
    return { width: this.level.width, height: this.level.height, targets: this.targets, source: this.source, shift: this.shift, allowed: this.allowed, light: this.light };
  }
}

/**
 * Full size. Inherited offsets already agree over large pieces, so only pixels near a join or the hole's edge are
 * reconsidered; `keepTogether` is what a pixel pays for each neighbour it would split from, which keeps pieces whole.
 */
function finishOffsets(
  image: TextureFillImage, out: Uint8ClampedArray, state: Uint8Array, coarse: Match, clean: Uint8Array, rand: () => number,
): Int32Array {
  const { width, height, data } = image;
  const offset = new Int32Array(width * height);
  const targets = patchTargets(state, width, height);
  const allowedAt = (s: number): boolean => clean[s] === 1
    && coarse.allowed[coarseOf(s)] === 1;
  const isTarget = new Uint8Array(width * height);
  const coarseOf = (p: number): number =>
    Math.min(((p / width) | 0) >> 1, coarse.height - 1) * coarse.width + Math.min((p % width) >> 1, coarse.width - 1);
  const { light } = coarse;
  const relight = (p: number, s: number, c: number): number =>
    light ? light[coarseOf(p) * 3 + c]! - light[coarseOf(s) * 3 + c]! : 0;
  const copy = (p: number): void => {
    if (state[p] !== FILL_HOLE) return;
    const s = (p + offset[p]!) * 4;
    const k = coarseOf(p) * 3;
    for (let c = 0; c < 3; c += 1) out[p * 4 + c] = data[s + c]! + coarse.shift[k + c]! + relight(p, p + offset[p]!, c);
  };
  let lastGood = -1;
  for (let p = 0; p < clean.length && lastGood < 0; p += 1) if (clean[p]) lastGood = p;
  for (const p of targets) {
    isTarget[p] = 1;
    const x = p % width;
    const y = (p / width) | 0;
    const q = coarseOf(p);
    const from = coarse.source[q]!;
    const sx = clamp(x + 2 * ((from % coarse.width) - (q % coarse.width)), HALF, width - 1 - HALF);
    const sy = clamp(y + 2 * (((from / coarse.width) | 0) - ((q / coarse.width) | 0)), HALF, height - 1 - HALF);
    let s = sy * width + sx;
    for (let reach = 2; !allowedAt(s) && reach <= 64; reach *= 2) for (let attempt = 0; attempt < 6 && !allowedAt(s); attempt += 1) {
      s = clamp(sy + Math.round((rand() * 2 - 1) * reach), HALF, height - 1 - HALF) * width
        + clamp(sx + Math.round((rand() * 2 - 1) * reach), HALF, width - 1 - HALF);
    }
    if (!clean[s]) s = lastGood;
    lastGood = s;
    offset[p] = s - p;
    copy(p);
  }
  const distance = (p: number, s: number, cutoff: number): number => {
    const x = p % width;
    const y = (p / width) | 0;
    const lr = relight(p, s, 0), lg = relight(p, s, 1), lb = relight(p, s, 2);
    let n = 0, r1 = 0, g1 = 0, b1 = 0, sum = 0;
    for (let j = -HALF; j <= HALF; j += 1) {
      if (y + j < 0 || y + j >= height) continue;
      for (let i = -HALF; i <= HALF; i += 1) {
        const t = p + j * width + i;
        if (x + i < 0 || x + i >= width || state[t] === FILL_IGNORED) continue;
        const a = t * 4;
        const b = (s + j * width + i) * 4;
        const r = out[a]! - data[b]! - lr;
        const g = out[a + 1]! - data[b + 1]! - lg;
        const c = out[a + 2]! - data[b + 2]! - lb;
        n += 1; r1 += r; g1 += g; b1 += c; sum += r * r + g * g + c * c;
      }
      if (n > 0 && sum - (r1 * r1 + g1 * g1 + b1 * b1) / n > cutoff * PATCH * PATCH) return Number.POSITIVE_INFINITY;
    }
    const keep = 1 / (n * (1 + SHIFT_PRICE));
    const r = clamp(r1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    const g = clamp(g1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    const b = clamp(b1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    return (sum - 2 * (r * r1 + g * g1 + b * b1)) / n + (1 + SHIFT_PRICE) * (r * r + g * g + b * b);
  };
  const around = [-1, 1, -width, width];
  const splits = (p: number, off: number): number => {
    let n = 0;
    for (const a of around) { const q = p + a; if (q >= 0 && q < offset.length && isTarget[q] && offset[q] !== off) n += 1; }
    return n;
  };
  let seams = Int32Array.from(targets);
  for (let pass = 0; pass < 6; pass += 1) {
    const kept: number[] = [];
    const reversed = pass % 2 === 1;
    for (let k = 0; k < seams.length; k += 1) {
      const p = seams[reversed ? seams.length - 1 - k : k]!;
      const own = offset[p]!;
      const apart = splits(p, own);
      if (apart === 0) continue;
      kept.push(p);
      const plain = distance(p, p + own, Number.POSITIVE_INFINITY);
      const keepTogether = 0.15 * plain + 2;
      let best = own;
      let bestCost = plain + apart * keepTogether;
      const consider = (off: number): void => {
        const s = p + off;
        if (off === best || s < 0 || s >= clean.length || !clean[s] || !allowedAt(s)) return;
        const extra = splits(p, off) * keepTogether;
        if (extra >= bestCost) return;
        const d = distance(p, s, bestCost - extra) + extra;
        if (d < bestCost) { best = off; bestCost = d; }
      };
      for (const a of around) { const q = p + a; if (q >= 0 && q < offset.length && isTarget[q]) consider(offset[q]!); }
      if (pass < 2) for (const a of around) consider(own + a);
      if (best !== own) { offset[p] = best; copy(p); }
    }
    if (reversed) kept.reverse();
    // Plain noise never settles into pieces, and there one join is as good as another.
    const settled = pass > 0 && kept.length > 0.9 * seams.length;
    seams = Int32Array.from(kept);
    if (settled) break;
  }
  return offset;
}

/** Local median, then mean of what lies near it, over the hole's outline: one missed edge must not tint its surround. */
function steadyOutline(points: Int32Array, values: Float32Array, width: number, radius: number, spread: number): void {
  const size = Math.max(1, radius);
  const cells = new Map<number, number[]>();
  const key = (p: number): number => ((((p / width) | 0) / size) | 0) * 65536 + (((p % width) / size) | 0);
  for (let n = 0; n < points.length; n += 1) {
    const k = key(points[n]!);
    const list = cells.get(k);
    if (list) list.push(n); else cells.set(k, [n]);
  }
  const steady = new Float32Array(values.length);
  for (const [k, members] of cells) {
    const near: number[] = [];
    for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) near.push(...(cells.get(k + j * 65536 + i) ?? []));
    for (let c = 0; c < 3; c += 1) {
      const sorted = near.map((n) => values[n * 3 + c]!).sort((a, b) => a - b);
      const middle = sorted[sorted.length >> 1]!;
      for (const n of members) {
        const x = points[n]! % width;
        const y = (points[n]! / width) | 0;
        let sum = 0, weight = 0;
        for (const m of near) {
          const dx = (points[m]! % width) - x;
          const dy = ((points[m]! / width) | 0) - y;
          const w = Math.exp(-(dx * dx + dy * dy) * 4 / (size * size));
          sum += w * clamp(values[m * 3 + c]!, middle - spread, middle + spread);
          weight += w;
        }
        steady[n * 3 + c] = sum / weight;
      }
    }
  }
  // A mismatch this large is another material meeting the hole, not lighting. Spreading it would cast a shadow inward.
  for (let n = 0; n < points.length; n += 1) {
    const most = Math.max(Math.abs(steady[n * 3]!), Math.abs(steady[n * 3 + 1]!), Math.abs(steady[n * 3 + 2]!));
    const keep = clamp((60 - most) / 30, 0, 1);
    for (let c = 0; c < 3; c += 1) steady[n * 3 + c] = steady[n * 3 + c]! * keep;
  }
  values.set(steady);
}

/** Adds the smooth correction that closes the step at the hole's edge and at the joins between copied pieces. */
function evenSeams(image: TextureFillImage, out: Uint8ClampedArray, state: Uint8Array, offset: Int32Array, coarse: Match): void {
  const { width, height, data } = image;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (state[y * width + x] === FILL_HOLE) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < x0) return;
  const { light } = coarse;
  const coarseOf = (p: number): number =>
    Math.min(((p / width) | 0) >> 1, coarse.height - 1) * coarse.width + Math.min((p % width) >> 1, coarse.width - 1);
  /** What the piece with source `s` shows at `p`. */
  const shown = (p: number, s: number, c: number): number =>
    data[s * 4 + c]! + (light ? light[coarseOf(p) * 3 + c]! - light[coarseOf(s) * 3 + c]! : 0);
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(width - 1, x1 + 1); y1 = Math.min(height - 1, y1 + 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  // The correction is smooth away from the seams, so a very large hole solves it on a smaller grid.
  const shrink = bw * bh > 8_000_000 ? 4 : bw * bh > 2_000_000 ? 2 : 1;
  const w = Math.ceil(bw / shrink);
  const h = Math.ceil(bh / shrink);
  const free = new Uint8Array(w * h).fill(1);
  const push = new Float32Array(w * h * 3);
  const edge = new Float32Array(w * h * 3);
  const edgeCount = new Uint16Array(w * h);
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const p = y * width + x;
    const cell = (((y - y0) / shrink) | 0) * w + (((x - x0) / shrink) | 0);
    if (state[p] !== FILL_HOLE) { free[cell] = 0; continue; }
    for (let side = 0; side < 4; side += 1) {
      if (side === 0 ? x === 0 : side === 1 ? x === width - 1 : side === 2 ? y === 0 : y === height - 1) continue;
      const step = side === 0 ? -1 : side === 1 ? 1 : side === 2 ? -width : width;
      const q = p + step;
      if (state[q] === FILL_IGNORED) continue;
      const s = p + offset[p]!;
      if (state[q] === FILL_KNOWN) {
        const at = (((((q / width) | 0) - y0) / shrink) | 0) * w + ((((q % width) - x0) / shrink) | 0);
        for (let c = 0; c < 3; c += 1) edge[at * 3 + c] = edge[at * 3 + c]! + data[q * 4 + c]! - shown(q, s + step, c);
        edgeCount[at] = edgeCount[at]! + 1;
      } else if (offset[q] !== offset[p] && side % 2 === 1) {
        const t = q + offset[q]!;
        const other = (((((q / width) | 0) - y0) / shrink) | 0) * w + ((((q % width) - x0) / shrink) | 0);
        for (let c = 0; c < 3; c += 1) {
          // Wanted step across the join: the mean of what each piece shows there. `push` carries what is missing.
          const here = shown(p, s, c), there = shown(q, t, c);
          const wanted = (shown(q, s + step, c) - here + there - shown(p, t - step, c)) / 2;
          const missing = clamp(wanted - (there - here), -40, 40);
          push[cell * 3 + c] = push[cell * 3 + c]! - missing;
          push[other * 3 + c] = push[other * 3 + c]! + missing;
        }
      }
    }
  }
  const outline: number[] = [];
  for (let k = 0; k < edgeCount.length; k += 1) if (edgeCount[k]! > 0) outline.push(k);
  if (outline.length === 0) return;
  const points = Int32Array.from(outline);
  const values = new Float32Array(points.length * 3);
  for (let n = 0; n < points.length; n += 1) for (let c = 0; c < 3; c += 1) values[n * 3 + c] = edge[points[n]! * 3 + c]! / edgeCount[points[n]!]!;
  steadyOutline(points, values, w, Math.max(4, Math.round(16 / shrink)), 10);

  // Fixed cells that no hole pixel touches (corners, ignored pixels) take their neighbours' value, or stay free.
  const membrane = new Float64Array(w * h * 3);
  const fixed = new Uint8Array(w * h);
  let mean = [0, 0, 0];
  for (let n = 0; n < points.length; n += 1) {
    const at = points[n]!;
    fixed[at] = 1; free[at] = 0;
    for (let c = 0; c < 3; c += 1) { membrane[at * 3 + c] = values[n * 3 + c]!; mean[c] = mean[c]! + values[n * 3 + c]!; }
  }
  mean = mean.map((v) => v / points.length);
  for (let k = 0; k < free.length; k += 1) {
    if (fixed[k]) continue;
    if (free[k] === 0) {
      let n = 0;
      const sum = [0, 0, 0];
      const cx = k % w;
      const cy = (k / w) | 0;
      for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) {
        const u = cx + i, v = cy + j;
        if (u < 0 || v < 0 || u >= w || v >= h || !fixed[v * w + u]) continue;
        n += 1;
        for (let c = 0; c < 3; c += 1) sum[c] = sum[c]! + membrane[(v * w + u) * 3 + c]!;
      }
      for (let c = 0; c < 3; c += 1) membrane[k * 3 + c] = n > 0 ? sum[c]! / n : mean[c]!;
    } else for (let c = 0; c < 3; c += 1) membrane[k * 3 + c] = mean[c]!;
  }
  solveByteHealMembrane(membrane, free, w, h, undefined, push);
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const p = y * width + x;
    if (state[p] !== FILL_HOLE) continue;
    const gx = clamp((x - x0 + 0.5) / shrink - 0.5, 0, w - 1);
    const gy = clamp((y - y0 + 0.5) / shrink - 0.5, 0, h - 1);
    const ix = gx | 0, iy = gy | 0;
    const jx = Math.min(ix + 1, w - 1), jy = Math.min(iy + 1, h - 1);
    const fx = gx - ix, fy = gy - iy;
    for (let c = 0; c < 3; c += 1) {
      const top = membrane[(iy * w + ix) * 3 + c]! * (1 - fx) + membrane[(iy * w + jx) * 3 + c]! * fx;
      const low = membrane[(jy * w + ix) * 3 + c]! * (1 - fx) + membrane[(jy * w + jx) * 3 + c]! * fx;
      out[p * 4 + c] = Math.round(shown(p, p + offset[p]!, c) + top * (1 - fy) + low * fy);
    }
  }
}

/**
 * Fills the `FILL_HOLE` pixels of `image` with texture from its known pixels and returns the new bytes, or null when
 * no clean patch exists to copy from. Same input and seed, same bytes.
 */
export function fillTexture(
  image: TextureFillImage, state: Uint8Array, options: { seed?: number; onProgress?: FillProgress } = {},
): Uint8ClampedArray | null {
  const { width, height } = image;
  const progress = options.onProgress ?? (() => undefined);
  const rand = mulberry32(options.seed ?? 1);
  const clean = cleanCentres(state, width, height);
  if (!clean.includes(1)) return null;

  const levels: Level[] = [halveBytes(image, state)];
  const usable = (level: Level): boolean => {
    const centres = cleanCentres(level.state, level.width, level.height);
    let n = 0;
    for (const c of centres) n += c;
    return n >= 64;
  };
  for (;;) {
    const last = levels[levels.length - 1]!;
    const deepest = holeDepth(last.state, last.width, last.height).reduce((a, b) => Math.max(a, b), 0);
    if (deepest <= COARSEST_DEPTH || levels.length >= MAX_LEVELS || Math.min(last.width, last.height) < COARSEST_MIN_EDGE * 2) break;
    const next = halve(last);
    if (!usable(next)) break;
    levels.push(next);
  }
  progress(0.08);

  const coarsest = levels[levels.length - 1]!;
  const coarsestDepth = holeDepth(coarsest.state, coarsest.width, coarsest.height);
  // Judged on the photo's own colours: with the lighting gone, two materials can look alike.
  const alike = surroundSources(coarsest, cleanCentres(coarsest.state, coarsest.width, coarsest.height), coarsestDepth);
  // Taken out of every level before any matching, so sources and targets are compared on the same footing.
  const lit = surroundLight(coarsest, coarsestDepth);
  if (lit) {
    const even = alike.slice();
    let left = 0;
    for (let p = 0; p < even.length; p += 1) {
      if (!even[p]) continue;
      let broken = 0;
      for (let j = -HALF; j <= HALF; j += 1) for (let i = -HALF; i <= HALF; i += 1) broken += lit.uneven[p + j * coarsest.width + i]!;
      if (broken > HALF) even[p] = 0;
      left += even[p]!;
    }
    if (left >= 12) alike.set(even);
  }
  let light = lit?.light ?? null;
  const lights: (Float32Array | null)[] = levels.map(() => null);
  for (let n = levels.length - 1; light && n >= 0; n -= 1) {
    const level = levels[n]!;
    if (n < levels.length - 1) light = widenLight(light, levels[n + 1]!.width, levels[n + 1]!.height, level.width, level.height);
    lights[n] = light;
    removeLight(level, light);
  }

  let match: Match | null = null;
  for (let n = levels.length - 1; n >= 0; n -= 1) {
    const level = levels[n]!;
    const depth = holeDepth(level.state, level.width, level.height);
    const centres = cleanCentres(level.state, level.width, level.height);
    let allowed: Uint8Array;
    if (!match) allowed = alike;
    else {
      allowed = new Uint8Array(centres.length);
      let count = 0;
      for (let p = 0; p < centres.length; p += 1) {
        if (!centres[p]) continue;
        const q = Math.min(((p / level.width) | 0) >> 1, match.height - 1) * match.width + Math.min((p % level.width) >> 1, match.width - 1);
        if (match.allowed[q]) { allowed[p] = 1; count += 1; }
      }
      if (count === 0) allowed = centres;
    }
    if (!allowed.includes(1)) { if (match) break; return null; }
    const search = new LevelSearch(level, allowed, depth, rand, lights[n]!);
    const large = search.targets.length > LARGE_LEVEL;
    const rounds = !match ? 8 : large ? (n === 0 ? 0 : 1) : n >= 2 ? 4 : n === 1 ? 2 : 1;
    const radius = !match ? Math.max(level.width, level.height) : n >= 2 ? 16 : n === 1 ? 4 : 1;
    if (match) search.inherit(match); else search.peel(depth);
    for (let round = 0; round < rounds; round += 1) {
      search.search(radius);
      search.vote(round === rounds - 1 ? 0.8 : 0.25);
    }
    match = search.result();
    lights[n] = null;
    levels.length = n;
    progress(0.08 + 0.62 * 0.5 ** n);
  }
  if (!match) return null;

  const out = new Uint8ClampedArray(image.data);
  const offset = finishOffsets(image, out, state, match, clean, rand);
  progress(0.88);
  evenSeams(image, out, state, offset, match);
  progress(1);
  return out;
}
