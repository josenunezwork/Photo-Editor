/**
 * The mark a blur leaves in a photo's frequencies. A disk or a smear weakens some of them and wipes out rings or stripes
 * whose distance is its size, and texture shows them best, where `edgeWidths` is easily misled. What is left of the photo is
 * taken to fall off as real scenes do (Field 1987), above an even floor of noise.
 */
import type { PhotoBlur } from './photoBlurShape';

type Pixels = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

const SIDE = 256;
/** Every fifth frequency each way, averaged with its neighbors. Too slow ones say nothing, and the fastest are noise. */
const EVERY = 5, SLOWEST = 0.025, FASTEST = 0.45;
/** What twenty sharp photos do, and how far they stray from it: steepness of the fall, its bend, and more of it in one direction than in others. */
const FALL = -1.9, FALL_STRAYS = 0.3, BEND_STRAYS = 0.25, LEAN_STRAYS = 0.25, TRUST = 30;
const UNKNOWNS = 8, ROUNDS = 4;

interface Frequencies { readonly at: Int32Array; readonly x: Float64Array; readonly y: Float64Array; readonly shape: readonly Float64Array[] }
let frequencies: Frequencies | undefined;
function frequenciesRead(): Frequencies {
  if (frequencies) return frequencies;
  const at: number[] = [], xs: number[] = [], ys: number[] = [];
  for (let row = 0; row < SIDE; row += EVERY) for (let column = 0; column < SIDE; column += EVERY) {
    const y = (row < SIDE / 2 ? row : row - SIDE) / SIDE, x = (column < SIDE / 2 ? column : column - SIDE) / SIDE, f = Math.hypot(x, y);
    // Half of the plane mirrors the other; the two axes hold the photo's sides and the blocks of its file.
    if (y <= 0 || f < SLOWEST || f > FASTEST || Math.min(Math.abs(x), y) < 1.5 / SIDE) continue;
    at.push(row * SIDE + column); xs.push(x); ys.push(y);
  }
  const shape = [(_: number, __: number) => 1, (fall: number) => fall, (fall: number) => fall * fall,
    (_: number, turn: number) => Math.cos(2 * turn), (_: number, turn: number) => Math.sin(2 * turn), (_: number, turn: number) => Math.cos(4 * turn), (_: number, turn: number) => Math.sin(4 * turn)]
    .map((part) => Float64Array.from(xs, (x, i) => part(Math.log(Math.hypot(x, ys[i]!)) + 2, Math.atan2(ys[i]!, x))));
  frequencies = { at: Int32Array.from(at), x: Float64Array.from(xs), y: Float64Array.from(ys), shape };
  return frequencies;
}

/** A row or a column of the plane, in place (Cooley and Tukey). */
function transform(re: Float64Array, im: Float64Array, from: number, step: number, cos: Float64Array, sin: Float64Array): void {
  for (let i = 1, j = 0; i < SIDE; i += 1) {
    let bit = SIDE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) for (const plane of [re, im]) { const a = from + i * step, b = from + j * step, kept = plane[a]!; plane[a] = plane[b]!; plane[b] = kept; }
  }
  for (let size = 2; size <= SIDE; size *= 2) {
    const half = size / 2, turn = SIDE / size;
    for (let i = 0; i < SIDE; i += size) for (let k = 0; k < half; k += 1) {
      const a = from + (i + k) * step, b = a + half * step, c = cos[k * turn]!, s = sin[k * turn]!;
      const r = re[b]! * c + im[b]! * s, m = im[b]! * c - re[b]! * s;
      re[b] = re[a]! - r; im[b] = im[a]! - m; re[a]! += r; im[a]! += m;
    }
  }
}

/** How strong each frequency is in the parts (256 square), as a logarithm and on average; null without such parts. */
export function readSpectrum(parts: readonly Pixels[]): Float64Array | null {
  const whole = parts.filter(({ width, height }) => width === SIDE && height === SIDE);
  if (whole.length === 0) return null;
  const { at } = frequenciesRead(), sum = new Float64Array(SIDE * SIDE), re = new Float64Array(SIDE * SIDE), im = new Float64Array(SIDE * SIDE);
  const cos = Float64Array.from({ length: SIDE / 2 }, (_, i) => Math.cos(2 * Math.PI * i / SIDE)), sin = Float64Array.from({ length: SIDE / 2 }, (_, i) => Math.sin(2 * Math.PI * i / SIDE));
  const fade = Float64Array.from({ length: SIDE }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / SIDE));
  const linear = Float64Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const lightOf = ({ data }: Pixels, plane: Float64Array) => {
    let mean = 0;
    for (let i = 0; i < plane.length; i += 1) mean += plane[i] = 0.2126 * linear[data[i * 4]!]! + 0.7152 * linear[data[i * 4 + 1]!]! + 0.0722 * linear[data[i * 4 + 2]!]!;
    mean /= plane.length;
    for (let i = 0; i < plane.length; i += 1) plane[i] = (plane[i]! - mean) * fade[i % SIDE]! * fade[i >> 8]!;
  };
  // Two parts at a time, one as the real and one as the imaginary half; each comes back out by its symmetry.
  for (let part = 0; part < whole.length; part += 2) {
    const second = whole[part + 1];
    lightOf(whole[part]!, re);
    if (second) lightOf(second, im); else im.fill(0);
    for (let y = 0; y < SIDE; y += 1) transform(re, im, y * SIDE, 1, cos, sin);
    for (let x = 0; x < SIDE; x += 1) transform(re, im, x, SIDE, cos, sin);
    for (let i = 0; i < re.length; i += 1) {
      const j = ((SIDE - (i >> 8)) & 255) * SIDE + ((SIDE - (i & 255)) & 255);
      const first = ((re[i]! + re[j]!) ** 2 + (im[i]! - im[j]!) ** 2) / 4, other = ((im[i]! + im[j]!) ** 2 + (re[i]! - re[j]!) ** 2) / 4;
      sum[i]! += (Math.log(first + 1e-9) + (second ? Math.log(other + 1e-9) : 0)) / whole.length;
    }
  }
  return Float64Array.from(at, (i) => {
    let near = 0;
    for (let row = -1; row <= 1; row += 1) for (let column = -1; column <= 1; column += 1) near += sum[(((i >> 8) + row) & 255) * SIDE + ((i + column) & 255)]!;
    return near / 9;
  });
}

/** How much of the frequency (`u`, times the size) a disk lets through: 2 J1(u) / u. */
function throughDisk(u: number): number {
  let sum = 0;
  for (let i = 0; i < 24; i += 1) { const turn = Math.PI * (i + 0.5) / 24; sum += Math.cos(u * Math.cos(turn)) * Math.sin(turn) ** 2; }
  return sum / 12;
}
let disk: Float64Array | undefined;
function letThrough(blur: PhotoBlur, { x, y }: Frequencies): Float64Array {
  disk ??= Float64Array.from({ length: 1600 }, (_, i) => throughDisk(i / 100) ** 2);
  if (blur.kind === 'disk') return x.map((across, i) => disk![Math.min(1599, Math.round(200 * Math.PI * blur.radius * Math.hypot(across, y[i]!)))]!);
  const turn = blur.degrees * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  return x.map((across, i) => { const u = Math.PI * blur.length * (across * cos + y[i]! * sin); return Math.abs(u) < 1e-6 ? 1 : (Math.sin(u) / u) ** 2; });
}

/** Solves the small system in place by elimination; it is always solvable, because the prior stands on its diagonal. */
function solve(matrix: Float64Array, right: Float64Array): void {
  for (let c = 0; c < UNKNOWNS; c += 1) for (let r = c + 1; r < UNKNOWNS; r += 1) {
    const by = matrix[r * UNKNOWNS + c]! / matrix[c * UNKNOWNS + c]!;
    for (let k = c; k < UNKNOWNS; k += 1) matrix[r * UNKNOWNS + k]! -= by * matrix[c * UNKNOWNS + k]!;
    right[r]! -= by * right[c]!;
  }
  for (let c = UNKNOWNS - 1; c >= 0; c -= 1) {
    for (let k = c + 1; k < UNKNOWNS; k += 1) right[c]! -= matrix[c * UNKNOWNS + k]! * right[k]!;
    right[c]! /= matrix[c * UNKNOWNS + c]!;
  }
}

/** How far the photo's frequencies are from those of a real scene behind this blur; 0 is no difference. */
export function spectrumMiss(seen: Float64Array): (blur: PhotoBlur | null) => number {
  const all = frequenciesRead(), { shape } = all, quiet = seen.slice().sort()[Math.floor(seen.length * 0.03)]!;
  const usual = [0, FALL, 0, 0, 0, 0, 0, 0], strays = [1e9, FALL_STRAYS, BEND_STRAYS, LEAN_STRAYS, LEAN_STRAYS, LEAN_STRAYS / 2, LEAN_STRAYS / 2, 1e9];
  const fit = (through: Float64Array | null, start: readonly number[]): { miss: number; found: number[] } => {
    const found = [...start], row = new Float64Array(UNKNOWNS);
    for (let round = 0; ; round += 1) {
      const matrix = new Float64Array(UNKNOWNS * UNKNOWNS), right = new Float64Array(UNKNOWNS), floor = Math.exp(found[7]!);
      let sum = 0;
      for (let i = 0; i < seen.length; i += 1) {
        let scene = 0;
        for (let j = 0; j < 7; j += 1) scene += found[j]! * shape[j]![i]!;
        const light = Math.exp(Math.min(40, scene)) * (through ? through[i]! : 1), off = seen[i]! - Math.log(light + floor), share = light / (light + floor);
        sum += Math.min(4, off * off);
        if (round === ROUNDS) continue;
        const weight = 1 / (1 + Math.abs(off));
        for (let j = 0; j < 7; j += 1) row[j] = share * shape[j]![i]!;
        row[7] = 1 - share;
        for (let j = 0; j < UNKNOWNS; j += 1) { const by = weight * row[j]!; right[j]! += by * off; for (let k = j; k < UNKNOWNS; k += 1) matrix[j * UNKNOWNS + k]! += by * row[k]!; }
      }
      if (round === ROUNDS) return { miss: Math.sqrt((sum + TRUST * strays.reduce((far, stray, j) => far + ((found[j]! - usual[j]!) / stray) ** 2, 0)) / seen.length), found };
      for (let j = 0; j < UNKNOWNS; j += 1) {
        for (let k = 0; k < j; k += 1) matrix[j * UNKNOWNS + k] = matrix[k * UNKNOWNS + j]!;
        const pull = TRUST / strays[j]! ** 2;
        matrix[j * UNKNOWNS + j]! += 0.01 + 0.001 * matrix[j * UNKNOWNS + j]! + pull;
        right[j]! += pull * (usual[j]! - found[j]!);
      }
      solve(matrix, right);
      for (let j = 0; j < UNKNOWNS; j += 1) found[j]! += Math.max(-3, Math.min(3, right[j]!));
    }
  };
  const sharp = fit(null, [quiet + 3, -3, 0, 0, 0, 0, 0, quiet]);
  return (blur) => (blur ? fit(letThrough(blur, all), sharp.found).miss : sharp.miss);
}
