// The ground round a thing, drawn on smoothly from all sides, and how far the photo lies from it: by it a hole in a thing is
// told from a print on it, and what belongs to the thing beside it from its ground. In a file of its own, as the page reads it too.

export interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Terms of the smooth ground: every product of x and y up to the third power. */
const TERMS = Array.from({ length: 4 }, (_, j) => Array.from({ length: 4 - j }, (_, i) => [i, j] as const)).flat(), SIZE = TERMS.length;

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4));
/** Cube roots for Lab, read from a table. */
const ROOTS = Float32Array.from({ length: 4097 }, (_, k) => (k / 4096 > 0.008856 ? Math.cbrt(k / 4096) : 7.787 * k / 4096 + 16 / 116));
const root = (v: number): number => ROOTS[Math.min(4096, Math.round(v * 4096))]!;
export const middle = (values: Float32Array | Float64Array): number => values.sort()[values.length >> 1] ?? 0;

export interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
export interface Look { readonly w: number; readonly h: number; readonly lab: Float32Array; /** 1 in the thing. */ readonly inside: Uint8Array }
/** The photo and the thing within `wide`, in cells of `by` pixels, each the mean of its pixels and then of its neighbours. */
export function lookAt({ data, width }: Photo, on: Uint8Array, by: number, w: number, h: number, { x0, x1, y0, y1 }: Box): Look {
  const lab = new Float32Array(w * h * 3), inside = new Uint8Array(w * h), share = 1 / (by * by);
  for (let v = y0; v < y1; v += 1) for (let u = x0, k = v * w + x0; u < x1; u += 1, k += 1) {
    let r = 0, g = 0, b = 0, held = 0;
    for (let y = 0; y < by; y += 1) for (let x = 0, i = (v * by + y) * width + u * by; x < by; x += 1, i += 1) { r += LINEAR[data[i * 4]!]!; g += LINEAR[data[i * 4 + 1]!]!; b += LINEAR[data[i * 4 + 2]!]!; held += on[i]!; }
    r *= share; g *= share; b *= share;
    const fx = root((0.412453 * r + 0.35758 * g + 0.180423 * b) / 0.950456), fy = root(0.212671 * r + 0.71516 * g + 0.072169 * b), fz = root((0.019334 * r + 0.119193 * g + 0.950227 * b) / 1.088754);
    lab[k * 3] = 116 * fy - 16; lab[k * 3 + 1] = 500 * (fx - fy); lab[k * 3 + 2] = 200 * (fy - fz);
    if (held * 2 * share >= 1) inside[k] = 1;
  }
  const soft = lab.slice();
  for (let v = y0 + 1; v < y1 - 1; v += 1) for (let o = (v * w + x0 + 1) * 3, end = (v * w + x1 - 1) * 3; o < end; o += 1) soft[o] = lab[o]! / 2 + (lab[o - 3]! + lab[o + 3]! + lab[o - w * 3]! + lab[o + w * 3]!) / 8;
  return { w, h, lab: soft, inside };
}

/** The same colors as `lookAt` gives cell by cell of one pixel each, but only where somebody asks: `at` makes sure of a place, and its three numbers stand at three times that. */
export function colorsAt({ data, width }: Photo): { readonly lab: Float32Array; readonly at: (p: number) => void } {
  const raw = new Float32Array(data.length / 4 * 3), lab = new Float32Array(raw.length), is = new Uint8Array(data.length / 4);
  const read = (p: number): void => {
    if (is[p]! & 1) return;
    is[p]! |= 1;
    const r = LINEAR[data[p * 4]!]!, g = LINEAR[data[p * 4 + 1]!]!, b = LINEAR[data[p * 4 + 2]!]!, fx = root((0.412453 * r + 0.35758 * g + 0.180423 * b) / 0.950456), fy = root(0.212671 * r + 0.71516 * g + 0.072169 * b), fz = root((0.019334 * r + 0.119193 * g + 0.950227 * b) / 1.088754);
    raw[p * 3] = 116 * fy - 16; raw[p * 3 + 1] = 500 * (fx - fy); raw[p * 3 + 2] = 200 * (fy - fz);
  };
  return { lab, at: (p) => {
    if (is[p]! & 2) return;
    is[p]! |= 2;
    const x = p % width;
    read(p);
    if (x === 0 || x === width - 1 || p < width || p >= is.length - width) { for (let o = p * 3; o < p * 3 + 3; o += 1) lab[o] = raw[o]!; return; }
    read(p - 1); read(p + 1); read(p - width); read(p + width);
    for (let o = p * 3; o < p * 3 + 3; o += 1) lab[o] = raw[o]! / 2 + (raw[o - 3]! + raw[o + 3]! + raw[o - width * 3]! + raw[o + width * 3]!) / 8;
  } };
}

/** Solves for three right sides at once, in place; false when the equations do not hold together. */
function solve(rows: Float64Array[]): boolean {
  for (let k = 0; k < SIZE; k += 1) {
    let best = k;
    for (let r = k + 1; r < SIZE; r += 1) if (Math.abs(rows[r]![k]!) > Math.abs(rows[best]![k]!)) best = r;
    [rows[k], rows[best]] = [rows[best]!, rows[k]!];
    const pivot = rows[k]!, by = pivot[k]!;
    if (Math.abs(by) < 1e-9) return false;
    for (let c = k; c < SIZE + 3; c += 1) pivot[c]! /= by;
    for (let r = 0; r < SIZE; r += 1) if (r !== k) { const times = rows[r]![k]!; for (let c = k; c < SIZE + 3; c += 1) rows[r]![c]! -= times * pivot[c]!; }
  }
  return true;
}

/** The smooth ground through the cells for which `isGround` holds: for each of the three numbers of Lab what each term counts. A place counts less the further off it is, so that something else standing there does not bend it. `stiff` holds back whatever bends it, for a place far from all of that ground. Null where too little ground is left. */
function groundThrough({ lab, w }: Look, wide: Box, isGround: (u: number, v: number) => boolean, stiff = 0): { readonly rows: readonly Float64Array[]; readonly spread: number } | null {
  const every = Math.max(2, Math.floor((wide.x1 - wide.x0) / 90)), at: number[] = [], terms: number[] = [];
  const sx = 2 / (wide.x1 - wide.x0), sy = 2 / (wide.y1 - wide.y0);
  for (let v = wide.y0; v < wide.y1; v += every) for (let u = wide.x0; u < wide.x1; u += every) if (isGround(u, v)) {
    const s = (u - wide.x0) * sx - 1, t = (v - wide.y0) * sy - 1;
    at.push((v * w + u) * 3); for (const [i, j] of TERMS) terms.push(s ** i * t ** j);
  }
  const many = at.length;
  if (many < 80) return null;
  const T = Float64Array.from(terms), weight = new Float64Array(many).fill(1), off = new Float64Array(many);
  let rows: Float64Array[] = [], spread = 0;
  for (let round = 0; round < 12; round += 1) {
    rows = Array.from({ length: SIZE }, () => new Float64Array(SIZE + 3));
    for (let k = 0; k < many; k += 1) for (let r = 0; r < SIZE; r += 1) {
      const row = rows[r]!, f = T[k * SIZE + r]! * weight[k]! ** 2, o = at[k]!;
      for (let c = 0; c < SIZE; c += 1) row[c]! += f * T[k * SIZE + c]!;
      for (let c = 0; c < 3; c += 1) row[SIZE + c]! += f * lab[o + c]!;
    }
    if (stiff) TERMS.forEach(([i, j], r) => { rows[r]![r]! += stiff * (i + j) * rows[0]![0]!; });
    if (!solve(rows)) return null;
    for (let k = 0; k < many; k += 1) {
      let sum = 0;
      for (let c = 0; c < 3; c += 1) { let is = -lab[at[k]! + c]!; for (let r = 0; r < SIZE; r += 1) is += T[k * SIZE + r]! * rows[r]![SIZE + c]!; sum += is * is; }
      off[k] = Math.sqrt(sum);
    }
    spread = Math.max(0.4, 1.48 * middle(off.slice()));
    for (let k = 0; k < many; k += 1) weight[k] = 1 / (1 + (off[k]! / (2 * spread)) ** 2);
  }
  return { rows, spread };
}
/** What the smooth ground has along a row, as powers of x: for each of them the three numbers of Lab. */
function alongRow(rows: readonly Float64Array[], t: number, line: Float64Array): Float64Array {
  line.fill(0);
  TERMS.forEach(([i, j], r) => { for (let c = 0; c < 3; c += 1) line[i * 3 + c]! += rows[r]![SIZE + c]! * t ** j; });
  return line;
}

/** How far each cell of the thing lies from the ground, in Lab. The ground is read between `box` and `wide`. */
export function offGround(look: Look, box: Box, wide: Box): Float32Array | null {
  const { h, inside, lab, w } = look, ground = groundThrough(look, wide, (u, v) => u < box.x0 || v < box.y0 || u >= box.x1 || v >= box.y1);
  if (!ground) return null;
  const out = new Float32Array(w * h).fill(1e3), line = new Float64Array(12), sx = 2 / (wide.x1 - wide.x0), sy = 2 / (wide.y1 - wide.y0);
  for (let v = Math.max(2, box.y0); v < Math.min(h - 2, box.y1); v += 1) {
    alongRow(ground.rows, (v - wide.y0) * sy - 1, line);
    for (let u = Math.max(2, box.x0), i = v * w + u; u < Math.min(w - 2, box.x1); u += 1, i += 1) if (inside[i]) {
      const s = (u - wide.x0) * sx - 1;
      let sum = 0;
      for (let c = 0; c < 3; c += 1) sum += (((line[9 + c]! * s + line[6 + c]!) * s + line[3 + c]!) * s + line[c]! - lab[i * 3 + c]!) ** 2;
      out[i] = Math.sqrt(sum);
    }
  }
  return out;
}

/** What holds back the ground that is drawn on into a thing from what bends it at its rim. */
const STIFF = 0.002;
/** The smooth ground itself, read only where `isGround` holds: one of the three numbers of Lab at a cell. */
export function smoothGround(look: Look, isGround: (p: number) => boolean, wide: Box): { readonly at: (p: number, c: number) => number; /** What the ground differs from it by in the middle, in Lab. */ readonly spread: number } | null {
  const { h, w } = look, ground = groundThrough(look, wide, (u, v) => isGround(v * w + u), STIFF);
  if (!ground) return null;
  const lines: (Float64Array | undefined)[] = Array.from({ length: h }), sx = 2 / (wide.x1 - wide.x0), sy = 2 / (wide.y1 - wide.y0);
  return { spread: ground.spread, at: (p, c) => {
    const u = p % w, v = (p - u) / w, line = lines[v] ??= alongRow(ground.rows, (v - wide.y0) * sy - 1, new Float64Array(12)), s = (u - wide.x0) * sx - 1;
    return ((line[9 + c]! * s + line[6 + c]!) * s + line[3 + c]!) * s + line[c]!;
  } };
}

/** Steps from each cell that is set to the nearest one that is not, near enough to a circle. */
export function depthOf(set: Uint8Array, w: number, h: number): Float32Array {
  const deep = new Float32Array(w * h);
  for (let i = w + 1; i < w * h; i += 1) if (set[i]) { const a = Math.min(deep[i - 1]!, deep[i - w]!) + 1, b = Math.min(deep[i - w - 1]!, deep[i - w + 1]!) + 1.41; deep[i] = a < b ? a : b; }
  for (let i = w * h - w - 2; i >= 0; i -= 1) if (set[i]) { const a = Math.min(deep[i + 1]!, deep[i + w]!) + 1, b = Math.min(deep[i + w + 1]!, deep[i + w - 1]!) + 1.41, c = a < b ? a : b; if (c < deep[i]!) deep[i] = c; }
  return deep;
}
