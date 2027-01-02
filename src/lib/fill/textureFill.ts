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
import { settleByteHealMembrane, solveByteHealMembrane } from '@/tools/paint/healMembraneMultigrid';

import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from './fillRoles';
import { MARK_CLEAN, MARK_TARGET, type LevelArrays, type TextureFillNative } from './textureFillWasm';

export interface TextureFillImage {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB bytes. Alpha is never read or written. */
  readonly data: Uint8ClampedArray;
}

export { FILL_HOLE, FILL_IGNORED, FILL_KNOWN };

/** `mulberry32` with its state in reach, so the native loops can carry on the same sequence. */
class Dice {
  constructor(public state: number) {}
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

export type FillProgress = (fraction: number) => void;

const HALF = 3;
const PATCH = 2 * HALF + 1;
/** R, G, B and two texture-energy planes. */
const CHANNELS = 5;
/** No smaller copy is made once every hole pixel is this close to the hole's edge: a patch then sees across most of it. */
const COARSEST_DEPTH = 5;
const COARSEST_MIN_EDGE = 20;
/**
 * Places to copy from that the coarsest level should still offer. What is chosen there is only adjusted afterwards, and
 * with the few dozen that fit beside a hole that small, a rock behind a person came back as a stair of one repeated piece.
 */
const ENOUGH_SOURCES = 1500;
/** A hole deeper than this has a middle that no patch sees out of: it goes on to a smaller copy while this many are left. */
const DEEP_HOLE = 14;
const FEWEST_SOURCES = 64;
const MAX_LEVELS = 9;
/** A level with more patches than this gets the fewest search rounds: the coarser levels already settled it. */
const LARGE_LEVEL = 150_000;
/**
 * Comparisons the coarsest level may spend trying sources from all over the surround for every target. Any compact hole
 * fits, however large; a thin one would need hundreds of times as many, and gets the sparser budget, with a floor.
 */
const PEEL_THOROUGH = 40_000_000;
const PEEL_SPARSE = 8_000_000;
const PEEL_FEWEST = 24;
/** Rounds of the coarsest level when its targets are too many for that: one look far away, then only nearby. */
const SPARSE_RADII: readonly number[] = [256, 32, 8];
/** Above this many pixels the lighting is read from a copy half the size: it is smooth, and the reading is slow. */
const LARGE_LIGHT = 400_000;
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
/** On a surround this much smoother than its steps, a fainter step is an edge as well: a wall and a floor in one tone. */
const FAINT_EDGE = 8;
const FAINT_EDGE_OVER_GRAIN = 10;
/** Lighting that changes by more than this between the hole's edge and its middle is an edge hidden in the hole: a horizon. */
const STEEPEST_LIGHT = 40;
/** Colour-and-energy distance from the hole's immediate surround beyond which a source is something else. */
const SURROUND_REACH = 26;

/** A smaller copy of the picture: `CHANNELS` numbers a pixel. */
export interface TextureFillLevel {
  readonly width: number;
  readonly height: number;
  readonly state: Uint8Array;
  readonly px: Float32Array;
}

interface Level extends TextureFillLevel {
  /** `holeDepth` and `cleanCentres` of `state`. */
  readonly depth: Uint16Array;
  readonly clean: Uint8Array;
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
export function holeDepth(state: Uint8Array, width: number, height: number): Uint16Array {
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
  const fullW = (width - 1) >> 1;
  const fullH = (height - 1) >> 1;
  const row4 = width * 4;
  const edgeCell = (x: number, y: number): void => {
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
        const d = k + row4;
        gy += Math.abs(data[d]! + 2 * data[d + 1]! + data[d + 2]! - luma); ny += 1;
      }
    }
    const q = y * w + x;
    out[q] = hole ? FILL_HOLE : ignored ? FILL_IGNORED : FILL_KNOWN;
    if (n === 0) return;
    const k = q * CHANNELS;
    px[k] = r / n; px[k + 1] = g / n; px[k + 2] = b / n;
    px[k + 3] = nx > 0 ? Math.min(ENERGY_LIMIT, gx / nx / 4) * ENERGY_GAIN : 0;
    px[k + 4] = ny > 0 ? Math.min(ENERGY_LIMIT, gy / ny / 4) * ENERGY_GAIN : 0;
  };
  for (let y = 0; y < h; y += 1) {
    if (y >= fullH) {
      for (let x = 0; x < w; x += 1) edgeCell(x, y);
      continue;
    }
    let p00 = (y * 2) * width;
    let p10 = p00 + width;
    let p20 = p10 + width;
    let k00 = p00 * 4;
    let k10 = p10 * 4;
    let k20 = p20 * 4;
    let q = y * w;
    let qk = q * CHANNELS;
    for (let x = 0; x < fullW; x += 1, p00 += 2, p10 += 2, p20 += 2, k00 += 8, k10 += 8, k20 += 8, q += 1, qk += CHANNELS) {
      if (
        state[p00] !== FILL_KNOWN || state[p00 + 1] !== FILL_KNOWN || state[p00 + 2] !== FILL_KNOWN
        || state[p10] !== FILL_KNOWN || state[p10 + 1] !== FILL_KNOWN || state[p10 + 2] !== FILL_KNOWN
        || state[p20] !== FILL_KNOWN || state[p20 + 1] !== FILL_KNOWN
      ) {
        edgeCell(x, y);
        continue;
      }
      const r00 = data[k00]!, g00 = data[k00 + 1]!, b00 = data[k00 + 2]!;
      const r01 = data[k00 + 4]!, g01 = data[k00 + 5]!, b01 = data[k00 + 6]!;
      const r10 = data[k10]!, g10 = data[k10 + 1]!, b10 = data[k10 + 2]!;
      const r11 = data[k10 + 4]!, g11 = data[k10 + 5]!, b11 = data[k10 + 6]!;
      const l00 = r00 + 2 * g00 + b00;
      const l01 = r01 + 2 * g01 + b01;
      const l02 = data[k00 + 8]! + 2 * data[k00 + 9]! + data[k00 + 10]!;
      const l10 = r10 + 2 * g10 + b10;
      const l11 = r11 + 2 * g11 + b11;
      const l12 = data[k10 + 8]! + 2 * data[k10 + 9]! + data[k10 + 10]!;
      const l20 = data[k20]! + 2 * data[k20 + 1]! + data[k20 + 2]!;
      const l21 = data[k20 + 4]! + 2 * data[k20 + 5]! + data[k20 + 6]!;
      const gx = Math.abs(l01 - l00) + Math.abs(l02 - l01) + Math.abs(l11 - l10) + Math.abs(l12 - l11);
      const gy = Math.abs(l10 - l00) + Math.abs(l11 - l01) + Math.abs(l20 - l10) + Math.abs(l21 - l11);
      out[q] = FILL_KNOWN;
      px[qk] = (r00 + r01 + r10 + r11) / 4;
      px[qk + 1] = (g00 + g01 + g10 + g11) / 4;
      px[qk + 2] = (b00 + b01 + b10 + b11) / 4;
      px[qk + 3] = Math.min(ENERGY_LIMIT, gx / 4 / 4) * ENERGY_GAIN;
      px[qk + 4] = Math.min(ENERGY_LIMIT, gy / 4 / 4) * ENERGY_GAIN;
    }
    for (let x = fullW; x < w; x += 1) edgeCell(x, y);
  }
  return { width: w, height: h, state: out, px, depth: holeDepth(out, w, h), clean: cleanCentres(out, w, h) };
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
  return { width: w, height: h, state: out, px: half, depth: holeDepth(out, w, h), clean: cleanCentres(out, w, h) };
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

export function largest(list: Uint16Array): number {
  let most = 0;
  for (const value of list) if (value > most) most = value;
  return most;
}

/** Marks hole pixels and every pixel whose patch reaches one. */
function nearHole(state: Uint8Array, width: number, height: number): Uint8Array {
  const near = new Uint8Array(width * height);
  const first = state.indexOf(FILL_HOLE);
  if (first < 0) return near;
  const lastIdx = state.lastIndexOf(FILL_HOLE);
  const minY = (first / width) | 0;
  const maxY = (lastIdx / width) | 0;
  const wide = new Uint8Array(width * height);
  let minX = width;
  let maxX = -1;
  for (let y = minY; y <= maxY; y += 1) {
    const rowStart = y * width;
    const rowEnd = rowStart + width;
    const firstX = state.indexOf(FILL_HOLE, y === minY ? first : rowStart);
    if (firstX < 0 || firstX >= rowEnd) continue;
    const x0 = firstX - rowStart;
    const rowLastX = state.lastIndexOf(FILL_HOLE, rowEnd - 1) - rowStart;
    if (x0 < minX) minX = x0;
    if (rowLastX > maxX) maxX = rowLastX;
    let last = -PATCH;
    const xLimit = Math.min(width + HALF, rowLastX + 2 * HALF + 1);
    for (let x = x0; x < xLimit; x += 1) {
      if (x < width && state[rowStart + x] === FILL_HOLE) last = x;
      if (x >= HALF && last >= x - 2 * HALF) wide[rowStart + x - HALF] = 1;
    }
  }
  const xStart = Math.max(0, minX - HALF);
  const xEnd = Math.min(width, maxX + HALF + 1);
  const yEnd = Math.min(height + HALF, maxY + 2 * HALF + 1);
  const last = new Int32Array(xEnd - xStart).fill(-PATCH);
  for (let y = minY; y < yEnd; y += 1) {
    const rowStart = y * width;
    const outRow = (y - HALF) * width;
    const canRead = y < height;
    const canWrite = y >= HALF;
    for (let x = xStart, i = 0; x < xEnd; x += 1, i += 1) {
      if (canRead && wide[rowStart + x]) last[i] = y;
      if (canWrite && last[i]! >= y - 2 * HALF) {
        const p = outRow + x;
        if (state[p] !== FILL_IGNORED) near[p] = 1;
      }
    }
  }
  return near;
}

/** The marked pixels in raster order. */
function listed(marks: Uint8Array): Int32Array {
  let count = 0;
  for (const mark of marks) count += mark;
  const list = new Int32Array(count);
  for (let p = 0, n = 0; p < marks.length; p += 1) if (marks[p]) list[n++] = p;
  return list;
}

/**
 * Sources that resemble what touches the hole. A hole on a backdrop may not be filled with parts of the product
 * standing elsewhere on it; a hole that reaches the product may, because then the product is in its surround.
 */
function surroundSources(level: Level): Uint8Array {
  const { width, height, state, px, depth, clean } = level;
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
  // Ring colours by RGB cell as wide as the reach, so only the cells around a colour can hold one alike.
  const across = Math.ceil(256 / SURROUND_REACH) + 2;
  const cellOf = (k: number): number => (((px[k]! / SURROUND_REACH) | 0) + 1) * across * across
    + (((px[k + 1]! / SURROUND_REACH) | 0) + 1) * across + ((px[k + 2]! / SURROUND_REACH) | 0) + 1;
  const cells: number[][] = Array.from({ length: across ** 3 }, () => []);
  for (const q of ring) cells[cellOf(q)]!.push(q);
  const around: number[] = [0];
  for (let r = -1; r <= 1; r += 1) for (let g = -1; g <= 1; g += 1) for (let c = -1; c <= 1; c += 1) {
    const step = r * across * across + g * across + c;
    if (step !== 0) around.push(step);
  }
  const resembles = (k: number): boolean => {
    const own = cellOf(k);
    const r = px[k]!, g = px[k + 1]!, b = px[k + 2]!, e = px[k + 3]!, f = px[k + 4]!;
    for (const step of around) {
      const cell = cells[own + step]!;
      for (let n = 0; n < cell.length; n += 1) {
        const q = cell[n]!;
        const dr = r - px[q]!, dg = g - px[q + 1]!, db = b - px[q + 2]!, de = e - px[q + 3]!, df = f - px[q + 4]!;
        if (dr * dr + dg * dg + db * db + de * de + df * df <= limit) return true;
      }
    }
    return false;
  };
  for (let p = 0; p < alike.length; p += 1) if (state[p] === FILL_KNOWN && resembles(p * CHANNELS)) alike[p] = 1;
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

/** Puts into the `free` cells the smooth surface that spans the others, bent by `push` where that is given. */
export function spanSurface(
  surface: Float64Array, free: Uint8Array, width: number, height: number, native: TextureFillNative | null | undefined, push?: Float32Array,
): void {
  if (native?.solveMembrane(surface, free, width, height, push)) settleByteHealMembrane(surface, free, width, height, push);
  else solveByteHealMembrane(surface, free, width, height, undefined, push);
}

/**
 * The smooth lighting of a surface with no strong edges at the hole, or null when an edge reaches it. Matching and
 * copying then see only the texture, so a fill follows a gradient instead of importing another spot's brightness.
 * Across an edge a smooth surface is meaningless and would leave a halo, hence the null.
 */
function surroundLight(level: Level, native: TextureFillNative | null): { light: Float32Array; uneven: Uint8Array } | null {
  const { width, height, state, px, depth } = level;
  const reach = 5;
  const falloff = new Float64Array((2 * reach + 1) ** 2);
  for (let j = -reach, n = 0; j <= reach; j += 1) for (let i = -reach; i <= reach; i += 1, n += 1) falloff[n] = Math.exp(-(i * i + j * j) / 8);
  const v0 = new Float64Array(3), vx = new Float64Array(3), vy = new Float64Array(3), value = new Float64Array(3);
  /** Puts the smooth surface at a pixel in `value` and returns how far the pixel's own brightness is from it. */
  const fit = (x: number, y: number): number => {
    // A plane fitted to the neighbourhood, read at its centre: a plain mean leans away from the hole on a gradient.
    let w0 = 0, wx = 0, wy = 0, xx = 0, xy = 0, yy = 0;
    v0.fill(0); vx.fill(0); vy.fill(0);
    for (let j = -reach, n = 0; j <= reach; j += 1) for (let i = -reach; i <= reach; i += 1, n += 1) {
      const u = x + i, v = y + j;
      if (u < 0 || v < 0 || u >= width || v >= height) continue;
      const q = v * width + u;
      if (state[q] !== FILL_KNOWN) continue;
      const w = falloff[n]!;
      w0 += w; wx += w * i; wy += w * j; xx += w * i * i; xy += w * i * j; yy += w * j * j;
      for (let c = 0; c < 3; c += 1) {
        const part = w * px[q * CHANNELS + c]!;
        v0[c] = v0[c]! + part; vx[c] = vx[c]! + part * i; vy[c] = vy[c]! + part * j;
      }
    }
    xx += 0.5; yy += 0.5;
    const a = xx * yy - xy * xy, b = xy * wy - wx * yy, d = wx * xy - xx * wy;
    const scale = w0 * a + wx * b + wy * d;
    let luma = 0;
    for (let c = 0; c < 3; c += 1) {
      value[c] = (v0[c]! * a + vx[c]! * b + vy[c]! * d) / scale;
      luma += (c === 1 ? 2 : 1) * (px[(y * width + x) * CHANNELS + c]! - value[c]!) / 4;
    }
    return Math.abs(luma);
  };
  // The outline alone decides whether there is lighting to take out, so it is read before the rest of the surround.
  const off: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (state[y * width + x] !== FILL_KNOWN) continue;
    let near = false;
    for (let j = -2; j <= 2 && !near; j += 1) for (let i = -2; i <= 2; i += 1) {
      const u = x + i, v = y + j;
      if (i * i + j * j <= 4 && u >= 0 && v >= 0 && u < width && v < height && depth[v * width + u]! > 0) { near = true; break; }
    }
    if (near) off.push(fit(x, y));
  }
  off.sort((a, b) => a - b);
  if (off.length === 0) return null;
  const grain = off[off.length >> 1]!;
  if (off[Math.floor(off.length * 0.97)]! > Math.min(EVEN_SURROUND, Math.max(FAINT_EDGE, grain * FAINT_EDGE_OVER_GRAIN))) return null;
  const light = new Float64Array(width * height * 3);
  const free = new Uint8Array(width * height);
  const uneven = new Uint8Array(width * height);
  const mean = [0, 0, 0];
  let known = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x;
    if (state[p] !== FILL_KNOWN) { free[p] = 1; continue; }
    const luma = fit(x, y);
    for (let c = 0; c < 3; c += 1) { light[p * 3 + c] = value[c]!; mean[c] = mean[c]! + value[c]!; }
    known += 1;
    // A fold or an edge the smooth surface runs through: its leftover would be copied in as a bright or dark streak.
    if (luma > EVEN_SURROUND) uneven[p] = 1;
  }
  for (let p = 0; p < free.length; p += 1) if (free[p]) for (let c = 0; c < 3; c += 1) light[p * 3 + c] = mean[c]! / known;
  spanSurface(light, free, width, height, native);
  // Two plain materials facing each other across the hole also pass the test above, but lighting that ramps far more
  // steeply inside the hole than beside it is an edge the hole is hiding. So is a steep ramp where that edge comes out
  // beside the hole as well.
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
  if (ninth(inner) > Math.min(2 * ninth(outer) + 3, STEEPEST_LIGHT / largest(depth))) return null;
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

/** `surroundLight` read from a copy of `level` half its size. */
function wideLight(level: Level, native: TextureFillNative | null): { light: Float32Array; uneven: Uint8Array } | null {
  const { width, height } = level;
  const half = halve(level);
  const lit = surroundLight(half, native);
  if (!lit) return null;
  const uneven = new Uint8Array(width * height);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) uneven[p] = lit.uneven[(y >> 1) * half.width + (x >> 1)]!;
  return { light: widenLight(lit.light, half.width, half.height, width, height), uneven };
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
  /** The patch being compared: its centre, each pixel's weight (0 outside the picture or not yet filled) and their sum. */
  private place = 0;
  private readonly around = new Float32Array(PATCH * PATCH);
  private total = 0;
  private inside = false;

  constructor(
    private readonly level: Level,
    readonly allowed: Uint8Array,
    depth: Uint16Array,
    private readonly rand: Dice,
    private readonly light: Float32Array | null,
    private readonly native: TextureFillNative | null,
  ) {
    const { width, height, state } = level;
    this.isTarget = nearHole(state, width, height);
    this.targets = listed(this.isTarget);
    this.source = new Int32Array(width * height);
    this.cost = new Float32Array(width * height);
    this.shift = new Float32Array(width * height * 3);
    this.sources = listed(allowed);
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

  /**
   * Makes `p` the patch that `distance` compares. Its whole weight is what every candidate's difference is finally
   * divided by, so knowing it first lets a poor candidate be dropped after a row or two, above all deep in the hole.
   */
  private look(p: number, filled: Uint8Array | null): void {
    const { width, height } = this.level;
    const { weight } = this;
    const x = p % width;
    const y = (p / width) | 0;
    this.place = p;
    this.inside = this.plain && filled === null && x >= HALF && y >= HALF && x < width - HALF && y < height - HALF;
    let total = 0;
    for (let j = 0, k = 0; j < PATCH; j += 1) for (let i = 0, t = p + (j - HALF) * width - HALF; i < PATCH; i += 1, k += 1, t += 1) {
      if (!this.inside) {
        const u = x + i - HALF, v = y + j - HALF;
        if (u < 0 || v < 0 || u >= width || v >= height || (filled !== null && !filled[t])) { this.around[k] = 0; continue; }
      }
      const w = weight[t]!;
      this.around[k] = w;
      total += w;
    }
    this.total = total;
  }

  /** Mean weighted squared difference from the patch looked at, after the best small colour shift; Infinity once it cannot beat `cutoff`. */
  private distance(s: number, cutoff: number): number {
    const { width, px } = this.level;
    const { light, around, total, place: p } = this;
    if (total <= 0) return Number.POSITIVE_INFINITY;
    // The spread about the mean only grows with more pixels, so it is a safe lower bound on the final sum. The hair
    // above one keeps rounding from dropping a candidate that would have tied.
    const most = cutoff * total * (1 + 1e-9);
    let known = 0, r1 = 0, g1 = 0, b1 = 0, sum = 0;
    for (let j = 0, k = 0; j < PATCH; j += 1) {
      let a = (p + (j - HALF) * width - HALF) * CHANNELS;
      let b = (s + (j - HALF) * width - HALF) * CHANNELS;
      for (let i = 0; i < PATCH; i += 1, k += 1, a += CHANNELS, b += CHANNELS) {
        const w = around[k]!;
        if (w === 0) continue;
        const r = px[a]! - px[b]!;
        const g = px[a + 1]! - px[b + 1]!;
        const c = px[a + 2]! - px[b + 2]!;
        const e = px[a + 3]! - px[b + 3]!;
        const f = px[a + 4]! - px[b + 4]!;
        known += w;
        r1 += w * r; g1 += w * g; b1 += w * c;
        sum += w * (r * r + g * g + c * c + e * e + f * f);
      }
      if (sum > most && sum - (r1 * r1 + g1 * g1 + b1 * b1) / known > most) return Number.POSITIVE_INFINITY;
    }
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

  /** Gives a target its first source. */
  private give(p: number, s: number): void {
    const c = this.cell(s);
    this.source[p] = s;
    this.uses[c] = this.uses[c]! + 1;
  }

  /** Starts from these sources instead, as they are. */
  take(from: Int32Array): void {
    this.uses.fill(0);
    for (const p of this.targets) {
      this.give(p, from[p]!);
      if (this.level.state[p] === FILL_HOLE) this.paint(p, from[p]!);
    }
  }

  private arrays(): LevelArrays {
    const { width, height, state, px } = this.level;
    const { weight, light, allowed, targets, source, cost, shift, uses, usesWidth } = this;
    return { width, height, state, px, weight, light, allowed, targets, source, cost, shift, uses, usesWidth };
  }

  /**
   * Works inward from the edge, giving each ring the source that best continues what is already there.
   * Returns false when there were too many targets to try sources from the whole surround for each.
   */
  peel(depth: Uint16Array): boolean {
    const full = Math.min(4000, this.sources.length);
    // A thin selection never becomes coarse: its first level holds most of a photo and tens of thousands of targets.
    const thorough = full * this.targets.length <= PEEL_THOROUGH;
    // One source in eight is enough to start from: the rounds that follow find the ones between.
    const samples = thorough ? Math.min(full, Math.max(500, this.sources.length >> 3)) : Math.max(PEEL_FEWEST, Math.floor(PEEL_SPARSE / this.targets.length));
    const stride = Math.max(1, Math.floor(this.sources.length / samples));
    const peeled = this.native?.peel(this.arrays(), { depth, sources: this.sources, stride, thorough }, this.rand) ?? false;
    if (!peeled) this.peelHere(depth, stride, thorough);
    for (const p of this.targets) this.give(p, this.source[p]!);
    return thorough;
  }

  private peelHere(depth: Uint16Array, stride: number, thorough: boolean): void {
    const { width, height, state } = this.level;
    const filled = new Uint8Array(width * height);
    const given = new Uint8Array(thorough ? 0 : width * height);
    let deepest = 0;
    for (let p = 0; p < filled.length; p += 1) {
      filled[p] = state[p] === FILL_KNOWN ? 1 : 0;
      if (depth[p]! > deepest) deepest = depth[p]!;
    }
    for (let ring = 0; ring <= deepest; ring += 1) {
      const done: number[] = [];
      for (const p of this.targets) {
        if (depth[p] !== ring) continue;
        this.look(p, filled);
        let best = Number.POSITIVE_INFINITY;
        let from = this.sources[(this.rand.next() * this.sources.length) | 0]!;
        for (let k = (this.rand.next() * stride) | 0; k < this.sources.length; k += stride) {
          const s = this.sources[k]!;
          const d = this.distance(s, best);
          if (d < best) { best = d; from = s; this.keepShift(p); }
        }
        if (!thorough) {
          const consider = (s: number): void => {
            if (s === from || s < 0 || s >= this.allowed.length || !this.allowed[s]) return;
            const d = this.distance(s, best);
            if (d < best) { best = d; from = s; this.keepShift(p); }
          };
          // What the sparser sample misses is nearly always beside a neighbour's source or close to the hole.
          for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) {
            const q = p + j * width + i;
            if (q >= 0 && q < given.length && given[q]) consider(this.source[q]! + p - q);
          }
          for (const around of [p, -1]) for (let reach = around === p ? 64 : 16; reach >= 1; reach >>= 1) {
            const centre = around === p ? p : from;
            consider(clamp(((centre / width) | 0) + Math.round((this.rand.next() * 2 - 1) * reach), HALF, height - 1 - HALF) * width
              + clamp((centre % width) + Math.round((this.rand.next() * 2 - 1) * reach), HALF, width - 1 - HALF));
          }
          given[p] = 1;
        }
        this.source[p] = from;
        if (ring > 0) {
          this.paint(p, from);
          done.push(p);
        }
      }
      for (const p of done) filled[p] = 1;
    }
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
          s = clamp(sy + Math.round((this.rand.next() * 2 - 1) * reach), HALF, height - 1 - HALF) * width
            + clamp(sx + Math.round((this.rand.next() * 2 - 1) * reach), HALF, width - 1 - HALF);
        }
      }
      if (!this.allowed[s]) s = this.sources[(this.rand.next() * this.sources.length) | 0]!;
      this.give(p, s);
      for (let k = 0; k < 3; k += 1) this.shift[p * 3 + k] = coarse.shift[q * 3 + k]!;
      if (state[p] === FILL_HOLE) this.paint(p, s);
    }
  }

  /** Searches within each radius in turn, repainting the hole after every one. `onRound` hears each round begin. */
  refine(radii: readonly number[], onRound: (round: number) => void = () => undefined): void {
    if (radii.length === 0 || this.native?.refine(this.arrays(), radii, this.rand, onRound)) return;
    radii.forEach((radius, round) => {
      onRound(round);
      this.search(radius);
      this.vote(round === radii.length - 1 ? 0.8 : 0.25);
    });
  }

  /** One pass down and one pass up: take a neighbour's offset, or a random one nearby, when it fits better. */
  private search(radius: number): void {
    const { width, height } = this.level;
    const { targets, source, cost, allowed, isTarget } = this;
    let sum = 0;
    for (const p of targets) { this.look(p, null); cost[p] = this.distance(source[p]!, Number.POSITIVE_INFINITY); this.keepShift(p); sum += cost[p]!; }
    this.repeatPrice = 0.5 * (sum / Math.max(1, targets.length)) + 1;
    for (let pass = 0; pass < 2; pass += 1) {
      const step = pass === 0 ? 1 : -1;
      for (let n = pass === 0 ? 0 : targets.length - 1; n >= 0 && n < targets.length; n += step) {
        const p = targets[n]!;
        this.look(p, null);
        let best = source[p]!;
        let bestCost = cost[p]! + this.repeats(best);
        for (let side = 0; side < 2; side += 1) {
          const off = (side === 0 ? 1 : width) * step;
          const q = p - off;
          if (q < 0 || q >= source.length || !isTarget[q]) continue;
          const s = source[q]! + off;
          if (s === best || s < 0 || s >= source.length || !allowed[s]) continue;
          const extra = this.repeats(s);
          const d = this.distance(s, bestCost - extra);
          if (d + extra < bestCost) { best = s; bestCost = d + extra; cost[p] = d; this.keepShift(p); }
        }
        for (let reach = radius; reach >= 1; reach >>= 1) {
          const sx = clamp((best % width) + Math.round((this.rand.next() * 2 - 1) * reach), HALF, width - 1 - HALF);
          const sy = clamp(((best / width) | 0) + Math.round((this.rand.next() * 2 - 1) * reach), HALF, height - 1 - HALF);
          const s = sy * width + sx;
          if (s === best || !allowed[s]) continue;
          const extra = this.repeats(s);
          const d = this.distance(s, bestCost - extra);
          if (d + extra < bestCost) { best = s; bestCost = d + extra; cost[p] = d; this.keepShift(p); }
        }
        if (best !== source[p]) this.assign(p, best);
      }
    }
  }

  /** Repaints the hole: each pixel is a vote of the patches over it, led by the patch centred on it. */
  private vote(sharpness: number): void {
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

/** Writes to `out` what pixel `p` shows through its offset: the source's colour with the shift and lighting that suit the place. */
function copyThrough(image: TextureFillImage, out: Uint8ClampedArray, offset: Int32Array, coarse: Match, p: number): void {
  const { width } = image;
  const { light, shift } = coarse;
  const coarseOf = (q: number): number =>
    Math.min(((q / width) | 0) >> 1, coarse.height - 1) * coarse.width + Math.min((q % width) >> 1, coarse.width - 1);
  const s = p + offset[p]!;
  const here = coarseOf(p) * 3, there = coarseOf(s) * 3;
  for (let c = 0; c < 3; c += 1) {
    out[p * 4 + c] = image.data[s * 4 + c]! + shift[here + c]! + (light ? light[here + c]! - light[there + c]! : 0);
  }
}

/**
 * Full size. Inherited offsets already agree over large pieces, so only pixels near a join or the hole's edge are
 * reconsidered; `keepTogether` is what a pixel pays for each neighbour it would split from, which keeps pieces whole.
 */
function finishOffsets(
  image: TextureFillImage, state: Uint8Array, coarse: Match, clean: Uint8Array, rand: Dice, native: TextureFillNative | null,
): { offset: Int32Array; out: Uint8ClampedArray | null } {
  const { width, height, data } = image;
  const { light } = coarse;
  const isTarget = nearHole(state, width, height);
  if (native) {
    const roles = isTarget.slice();
    for (let p = 0; p < roles.length; p += 1) roles[p] = state[p]! + (roles[p] ? MARK_TARGET : 0) + (clean[p] ? MARK_CLEAN : 0);
    const found = native.finish({
      width, height, data, state: roles, coarseWidth: coarse.width, coarseHeight: coarse.height,
      coarseAllowed: coarse.allowed, coarseSource: coarse.source, shift: coarse.shift, light,
    }, rand);
    // Its painted hole stays behind: `evenSeams` writes every hole pixel anew from the offsets.
    if (found) return { offset: found, out: null };
  }
  const offset = new Int32Array(width * height);
  const out = new Uint8ClampedArray(data);
  const targets = listed(isTarget);
  const allowedAt = (s: number): boolean => clean[s] === 1
    && coarse.allowed[coarseOf(s)] === 1;
  const coarseOf = (p: number): number =>
    Math.min(((p / width) | 0) >> 1, coarse.height - 1) * coarse.width + Math.min((p % width) >> 1, coarse.width - 1);
  const copy = (p: number): void => { if (state[p] === FILL_HOLE) copyThrough(image, out, offset, coarse, p); };
  let lastGood = -1;
  for (let p = 0; p < clean.length && lastGood < 0; p += 1) if (clean[p]) lastGood = p;
  for (const p of targets) {
    const x = p % width;
    const y = (p / width) | 0;
    const q = coarseOf(p);
    const from = coarse.source[q]!;
    const sx = clamp(x + 2 * ((from % coarse.width) - (q % coarse.width)), HALF, width - 1 - HALF);
    const sy = clamp(y + 2 * (((from / coarse.width) | 0) - ((q / coarse.width) | 0)), HALF, height - 1 - HALF);
    let s = sy * width + sx;
    for (let reach = 2; !allowedAt(s) && reach <= 64; reach *= 2) for (let attempt = 0; attempt < 6 && !allowedAt(s); attempt += 1) {
      s = clamp(sy + Math.round((rand.next() * 2 - 1) * reach), HALF, height - 1 - HALF) * width
        + clamp(sx + Math.round((rand.next() * 2 - 1) * reach), HALF, width - 1 - HALF);
    }
    if (!clean[s]) s = lastGood;
    lastGood = s;
    offset[p] = s - p;
    copy(p);
  }
  const ignored = state.includes(FILL_IGNORED);
  // The patch at the pixel being decided, read once for all of its candidates.
  const seen = new Int32Array(PATCH * PATCH * 3);
  const present = new Uint8Array(PATCH * PATCH);
  let whole = true;
  let inPatch = 0;
  const look = (p: number): void => {
    const x = p % width;
    const y = (p / width) | 0;
    whole = !ignored && x >= HALF && y >= HALF && x < width - HALF && y < height - HALF;
    inPatch = whole ? PATCH * PATCH : 0;
    for (let j = 0, n = 0; j < PATCH; j += 1) for (let i = 0, t = p + (j - HALF) * width - HALF; i < PATCH; i += 1, n += 1, t += 1) {
      const u = x + i - HALF, v = y + j - HALF;
      if (!whole) {
        present[n] = u >= 0 && v >= 0 && u < width && v < height && state[t] !== FILL_IGNORED ? 1 : 0;
        if (!present[n]) continue;
        inPatch += 1;
      }
      seen[n * 3] = out[t * 4]!; seen[n * 3 + 1] = out[t * 4 + 1]!; seen[n * 3 + 2] = out[t * 4 + 2]!;
    }
  };
  const settle = (n: number, r1: number, g1: number, b1: number, sum: number): number => {
    const keep = 1 / (n * (1 + SHIFT_PRICE));
    const r = clamp(r1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    const g = clamp(g1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    const b = clamp(b1 * keep, -SHIFT_LIMIT, SHIFT_LIMIT);
    return (sum - 2 * (r * r1 + g * g1 + b * b1)) / n + (1 + SHIFT_PRICE) * (r * r + g * g + b * b);
  };
  /**
   * Mean squared difference between the patch last looked at and the one at `s`; Infinity once it cannot beat `cutoff`.
   * Summed in whole numbers. The lighting between the two places is one constant shift, which moves no pixel's distance
   * from the mean, so it only has to be allowed for in the final sums.
   */
  const distance = (p: number, s: number, cutoff: number): number => {
    let n = 0, r1 = 0, g1 = 0, b1 = 0, sum = 0;
    const most = cutoff * inPatch * (1 + 1e-9);
    for (let j = 0, k = 0, a = 0, b = (s - HALF * width - HALF) * 4; j < PATCH; j += 1, b += (width - PATCH) * 4) {
      for (let i = 0; i < PATCH; i += 1, k += 1, a += 3, b += 4) {
        if (!whole && !present[k]) continue;
        const r = (seen[a]! - data[b]!) | 0;
        const g = (seen[a + 1]! - data[b + 1]!) | 0;
        const c = (seen[a + 2]! - data[b + 2]!) | 0;
        n = (n + 1) | 0; r1 = (r1 + r) | 0; g1 = (g1 + g) | 0; b1 = (b1 + c) | 0;
        sum = (sum + Math.imul(r, r) + Math.imul(g, g) + Math.imul(c, c)) | 0;
      }
      if (sum > most && sum - (r1 * r1 + g1 * g1 + b1 * b1) / n > most) return Number.POSITIVE_INFINITY;
    }
    if (!light) return settle(n, r1, g1, b1, sum);
    const here = coarseOf(p) * 3, there = coarseOf(s) * 3;
    const lr = light[here]! - light[there]!, lg = light[here + 1]! - light[there + 1]!, lb = light[here + 2]! - light[there + 2]!;
    return settle(n, r1 - n * lr, g1 - n * lg, b1 - n * lb, sum - 2 * (lr * r1 + lg * g1 + lb * b1) + n * (lr * lr + lg * lg + lb * lb));
  };
  const around = [-1, 1, -width, width];
  const beside = new Int32Array(4);
  /** An offset no pixel can have, for neighbours that are not targets. */
  const NONE = 0x7fffffff;
  const splits = (off: number): number =>
    (beside[0] !== NONE && beside[0] !== off ? 1 : 0) + (beside[1] !== NONE && beside[1] !== off ? 1 : 0)
    + (beside[2] !== NONE && beside[2] !== off ? 1 : 0) + (beside[3] !== NONE && beside[3] !== off ? 1 : 0);
  // When each small block of pixels last changed. A pixel that kept its offset, with nothing in its patch changed
  // since, would be compared with the same candidates and keep it again.
  const blocks = (width >> 3) + 1;
  const changedAt = new Int32Array(blocks * ((height >> 3) + 1));
  const touched = (p: number, since: number): boolean => {
    const x = p % width, y = (p / width) | 0;
    const left = Math.max(0, x - HALF) >> 3, right = Math.min(width - 1, x + HALF) >> 3;
    const low = Math.min(height - 1, y + HALF) >> 3;
    for (let v = Math.max(0, y - HALF) >> 3; v <= low; v += 1) for (let u = left; u <= right; u += 1) if (changedAt[v * blocks + u]! >= since) return true;
    return false;
  };
  let tick = 0;
  let seams = targets;
  let visited: Int32Array | null = null;
  for (let pass = 0; pass < 6; pass += 1) {
    const kept = new Int32Array(seams.length);
    const keptAt = new Int32Array(seams.length);
    let count = 0;
    const reversed = pass % 2 === 1;
    for (let k = 0; k < seams.length; k += 1) {
      const at = reversed ? seams.length - 1 - k : k;
      const p = seams[at]!;
      const own = offset[p]!;
      for (let side = 0; side < 4; side += 1) {
        const q = p + around[side]!;
        beside[side] = q >= 0 && q < offset.length && isTarget[q] ? offset[q]! : NONE;
      }
      const apart = splits(own);
      if (apart === 0) continue;
      tick += 1;
      kept[count] = p; keptAt[count] = tick;
      count += 1;
      if (visited && !touched(p, visited[at]!)) continue;
      look(p);
      const plain = distance(p, p + own, Number.POSITIVE_INFINITY);
      const keepTogether = 0.15 * plain + 2;
      let best = own;
      let bestCost = plain + apart * keepTogether;
      /** `among`: how many of `beside` were tried before. Neighbours often agree, and an offset that lost would lose again. */
      const consider = (off: number, among: number): void => {
        const s = p + off;
        for (let n = 0; n < among; n += 1) if (beside[n] === off) return;
        if (off === best || s < 0 || s >= clean.length || !clean[s] || !allowedAt(s)) return;
        const extra = splits(off) * keepTogether;
        if (extra >= bestCost) return;
        const d = distance(p, s, bestCost - extra) + extra;
        if (d < bestCost) { best = off; bestCost = d; }
      };
      for (let side = 0; side < 4; side += 1) if (beside[side] !== NONE) consider(beside[side]!, side);
      if (pass < 2) for (const a of around) consider(own + a, 4);
      if (best !== own) {
        offset[p] = best; copy(p);
        changedAt[(((p / width) | 0) >> 3) * blocks + ((p % width) >> 3)] = tick;
      }
    }
    // Plain noise never settles into pieces, and there one join is as good as another.
    const settled = pass > 0 && count > 0.9 * seams.length;
    seams = kept.subarray(0, count);
    visited = keptAt.subarray(0, count);
    if (reversed) { seams.reverse(); visited.reverse(); }
    if (settled) break;
  }
  return { offset, out };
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
function evenSeams(image: TextureFillImage, out: Uint8ClampedArray, state: Uint8Array, offset: Int32Array, coarse: Match,
  native: TextureFillNative | null): void {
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
    const own = offset[p]!;
    // Inside one copied piece, away from the outline, there is no step to close.
    if (x > 0 && y > 0 && x < width - 1 && y < height - 1
      && offset[p + 1] === own && offset[p + width] === own && state[p + 1] === FILL_HOLE && state[p + width] === FILL_HOLE
      && state[p - 1] === FILL_HOLE && state[p - width] === FILL_HOLE) continue;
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
  if (outline.length === 0) {
    // Nothing known touches the hole, so there is no step to close.
    for (let p = 0; p < state.length; p += 1) if (state[p] === FILL_HOLE) copyThrough(image, out, offset, coarse, p);
    return;
  }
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
  spanSurface(membrane, free, w, h, native, push);
  for (let y = y0; y <= y1; y += 1) {
    const gy = clamp((y - y0 + 0.5) / shrink - 0.5, 0, h - 1);
    const iy = gy | 0, jy = Math.min(iy + 1, h - 1), fy = gy - iy;
    const lightRow = Math.min(y >> 1, coarse.height - 1) * coarse.width;
    for (let x = x0; x <= x1; x += 1) {
      const p = y * width + x;
      if (state[p] !== FILL_HOLE) continue;
      const gx = clamp((x - x0 + 0.5) / shrink - 0.5, 0, w - 1);
      const ix = gx | 0, jx = Math.min(ix + 1, w - 1), fx = gx - ix;
      const s = p + offset[p]!;
      const here = light ? (lightRow + Math.min(x >> 1, coarse.width - 1)) * 3 : 0;
      const there = light ? coarseOf(s) * 3 : 0;
      for (let c = 0; c < 3; c += 1) {
        const top = membrane[(iy * w + ix) * 3 + c]! * (1 - fx) + membrane[(iy * w + jx) * 3 + c]! * fx;
        const low = membrane[(jy * w + ix) * 3 + c]! * (1 - fx) + membrane[(jy * w + jx) * 3 + c]! * fx;
        const copied = data[s * 4 + c]! + (light ? light[here + c]! - light[there + c]! : 0);
        out[p * 4 + c] = Math.round(copied + top * (1 - fy) + low * fy);
      }
    }
  }
}

/** An idea of what stood behind the hole (startFromIdea.ts). It says where the search starts, and none of it is copied. */
export interface TextureFillIdea {
  /** Whether to start on a copy whose pixels are `f` of the picture's and that has so many targets, and make no smaller one. */
  startsOn(f: number, targets: number): boolean;
  /**
   * The source of every target on that copy, from those the smaller one found (`before`). Null where the copy shows more
   * than the idea does: from there on the search goes on by itself.
   */
  sources(level: TextureFillLevel, f: number, places: { readonly targets: Int32Array; readonly allowed: Uint8Array; readonly before: Int32Array | null }, random: () => number): Int32Array | null;
}

export interface TextureFillOptions {
  readonly seed?: number;
  readonly idea?: TextureFillIdea;
  readonly onProgress?: FillProgress;
  /** The native loops, when the host has them. They change how long the fill takes, never its bytes. */
  readonly native?: TextureFillNative | null;
}

/**
 * Fills the `FILL_HOLE` pixels of `image` with texture from its known pixels and returns the new bytes, or null when
 * no clean patch exists to copy from. Same input and seed, same bytes.
 */
export function fillTexture(
  image: TextureFillImage, state: Uint8Array, options: TextureFillOptions = {},
): Uint8ClampedArray | null {
  const { width, height } = image;
  const progress = options.onProgress ?? (() => undefined);
  const rand = new Dice(options.seed ?? 1);
  const native = options.native ?? null;
  const { idea } = options;
  const clean = cleanCentres(state, width, height);
  if (!clean.includes(1)) return null;

  const levels: Level[] = [halveBytes(image, state)];
  const sourcesOn = (level: Level): number => {
    let n = 0;
    for (const c of level.clean) n += c;
    return n;
  };
  for (;;) {
    const last = levels[levels.length - 1]!;
    const deepest = largest(last.depth);
    if (deepest <= COARSEST_DEPTH || levels.length >= MAX_LEVELS || Math.min(last.width, last.height) < COARSEST_MIN_EDGE * 2) break;
    if (idea?.startsOn(2 ** levels.length, listed(nearHole(last.state, last.width, last.height)).length)) break;
    const next = halve(last);
    if (sourcesOn(next) < (deepest > DEEP_HOLE ? FEWEST_SOURCES : ENOUGH_SOURCES)) break;
    levels.push(next);
  }
  progress(0.08);

  const coarsest = levels[levels.length - 1]!;
  // Judged on the photo's own colours: with the lighting gone, two materials can look alike.
  const alike = surroundSources(coarsest);
  // Taken out of every level before any matching, so sources and targets are compared on the same footing. An idea has its own light.
  const lit = idea ? null : coarsest.state.length > LARGE_LIGHT ? wideLight(coarsest, native) : surroundLight(coarsest, native);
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
    const { depth, clean: centres } = level;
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
    const search = new LevelSearch(level, allowed, depth, rand, lights[n]!, native);
    const large = search.targets.length > LARGE_LEVEL;
    const rounds = !match ? 8 : large ? (n === 0 ? 0 : 1) : n >= 2 ? 4 : n === 1 ? 2 : 1;
    const radius = !match ? Math.max(level.width, level.height) : n >= 2 ? 16 : n === 1 ? 4 : 1;
    let thorough = true;
    if (match) search.inherit(match); else if (!idea) thorough = search.peel(depth);
    const start = idea?.sources(level, 2 ** (n + 1), { targets: search.targets, allowed, before: match ? search.source : null }, () => rand.next());
    if (start) search.take(start);
    else if (thorough) search.refine(Array.from({ length: rounds }, () => radius));
    // Nearly all of a thin selection's time goes here, so its rounds are told apart.
    else search.refine(SPARSE_RADII, (round) => progress(0.08 + (0.62 * 0.5 ** n * (round + 1)) / (SPARSE_RADII.length + 1)));
    match = search.result();
    lights[n] = null;
    levels.length = n;
    progress(0.08 + 0.62 * 0.5 ** n);
  }
  if (!match) return null;

  const finished = finishOffsets(image, state, match, clean, rand, native);
  progress(0.88);
  const out = finished.out ?? new Uint8ClampedArray(image.data);
  evenSeams(image, out, state, finished.offset, match, native);
  progress(1);
  return out;
}
