/**
 * Image Size's Detail: a larger photo with clean edges, made without a model.
 * 1. Seam-free local JPEG 8x8 deblocking in linear light before enlarging (opaque neighborhoods only).
 * 2. Perceptual sqrt-space directional cubic doubling along 0°, 45°, 90° or 135° (Zhou, Shen and Dong 2012)
 *    and perceptual-space resampling, carried as `sqrt(rgb) * alpha` so opaque and partially transparent tiles
 *    stay bit-for-bit consistent across tile seams and cutout edges keep their color.
 * 3. Perceptual-space iterative back-projection against an exact linear-light area-box shrink, damped on flat
 *    and JPEG-blocky regions, followed by curvature-guarded along-edge tangent smoothing.
 * 4. Halo-free per-channel-clamped local-range tone finish.
 * Works in linear light on RGBA16F half floats in bands of rows so the whole larger picture is never in memory.
 */

/** One band of rows of the larger picture. */
export interface DetailBand {
  readonly width: number;
  readonly height: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  /** The band's rows in the larger picture: `top` up to, not including, `bottom`. */
  readonly top: number;
  readonly bottom: number;
  /** 0 is natural, 1 is crisp. */
  readonly crispness: number;
  /** The rows of the photo that {@link detailSourceRows} names, top down: linear half-float RGBA. */
  readonly pixels: Uint16Array;
}

/** Writes numbers as half floats into `target`, from `at` on. The engine has this, and nothing in here may import the engine. */
export type WriteHalf = (values: Float32Array, target: Uint16Array, at: number) => void;

const TILE_WIDTH = 512;
const DOUBLE_FROM = 1.35;
const CORRECT_UP_TO = 8;
const MARGIN = 18;
const MARGIN_UNDOUBLED = 12;
const LARGEST_MARGIN = 64;
const REACH = 6;
const DIRECTION_UNSURE = 1.25;
const DIRECTION_SURE = 2;
const HALF_ONE = 0x3c00;

let halfValues: Float32Array | null = null;

/** The number each half float stands for. What no layer may hold (infinite, not a number) reads as 0. */
function valuesOfHalf(): Float32Array {
  if (halfValues) return halfValues;
  const values = new Float32Array(65_536);
  for (let bits = 0; bits < 65_536; bits += 1) {
    const exponent = (bits >> 10) & 31, fraction = bits & 1023;
    const size = exponent === 31 ? 0 : exponent === 0 ? fraction * 2 ** -24 : (1 + fraction / 1024) * 2 ** (exponent - 15);
    values[bits] = bits & 0x8000 ? -size : size;
  }
  halfValues = values;
  return values;
}

function toneOf(r: number, g: number, b: number): number {
  return 0.299 * Math.sqrt(r > 0 ? r : 0) + 0.587 * Math.sqrt(g > 0 ? g : 0) + 0.114 * Math.sqrt(b > 0 ? b : 0);
}

function sqrtToneOf(r: number, g: number, b: number): number {
  return 0.299 * (r > 0 ? r : 0) + 0.587 * (g > 0 ? g : 0) + 0.114 * (b > 0 ? b : 0);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = (x - e0) / (e1 - e0);
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

const signedSqrt = (v: number) => (v >= 0 ? Math.sqrt(v) : -Math.sqrt(-v));
const signedSquare = (v: number) => (v >= 0 ? v * v : -(v * v));

interface Plan {
  readonly doublings: number;
  readonly corrects: boolean;
}

function planFor({ width, height, targetWidth, targetHeight }: Omit<DetailBand, 'pixels'>): Plan {
  const least = Math.min(targetWidth / width, targetHeight / height);
  const most = Math.max(targetWidth / width, targetHeight / height);
  return { doublings: least > 2 * DOUBLE_FROM ? 2 : least > DOUBLE_FROM ? 1 : 0, corrects: most <= CORRECT_UP_TO };
}

interface Stretch {
  readonly from: number;
  readonly to: number;
  readonly under: number;
  readonly underEnd: number;
  readonly first: number;
  readonly end: number;
}

function stretchOf(start: number, stop: number, source: number, target: number, { doublings, corrects }: Plan): Stretch {
  const margin = corrects ? Math.min(LARGEST_MARGIN, Math.ceil((doublings > 0 ? MARGIN : MARGIN_UNDOUBLED) * target / source)) : 4;
  const from = Math.max(0, start - margin);
  const to = Math.min(target, stop + margin);
  // Every source pixel in [under, underEnd) overlaps [from, to) so boxWeightsFor never gets an empty row.
  const under = Math.max(0, Math.floor((from * source) / target));
  const underEnd = Math.min(source, Math.max(under + 1, Math.ceil((to * source) / target)));
  return { from, to, under, underEnd, first: Math.max(0, under - REACH), end: Math.min(source, underEnd + REACH) };
}

/** The rows of the photo a band is made from: the first, and one past the last. */
export function detailSourceRows(band: Omit<DetailBand, 'pixels'>): readonly [first: number, end: number] {
  const { first, end } = stretchOf(band.top, band.bottom, band.height, band.targetHeight, planFor(band));
  return [first, end];
}

/**
 * Makes one band, pausing after each tile so that whoever runs it can do something else in between. The result is
 * linear half-float RGBA with its rows bottom up, as a texture holds them.
 */
export function* enlargeBand(band: DetailBand, writeHalf: WriteHalf): Generator<undefined, Uint16Array<ArrayBuffer>, undefined> {
  const { width, height, targetWidth, targetHeight, top, bottom, pixels } = band;
  const plan = planFor(band);
  const rows = stretchOf(top, bottom, height, targetHeight, plan);
  if (width < 2 || height < 2 || targetWidth < width || targetHeight < height || pixels.length !== width * (rows.end - rows.first) * 4) {
    throw new Error('Detail can only enlarge a photo from the rows it needs.');
  }
  const out = new Uint16Array(targetWidth * (bottom - top) * 4);
  for (let left = 0; left < targetWidth; left += TILE_WIDTH) {
    const right = Math.min(targetWidth, left + TILE_WIDTH);
    enlargeTile(band, plan, rows, stretchOf(left, right, width, targetWidth, plan), left, right, (row, line) => {
      writeHalf(row, out, ((bottom - 1 - line) * targetWidth + left) * 4);
    });
    yield;
  }
  return out;
}

interface Picture {
  readonly data: Float32Array;
  readonly width: number;
  readonly height: number;
}

/**
 * Seam-free local JPEG 8x8 deblocking indexed by global source coordinates.
 * Requires all four tap pixels to have alpha === 1 so premultiplied alpha edges are never touched,
 * while opaque regions of partially transparent layers match opaque tiles identically.
 */
function deblockSource(photo: Picture, firstX: number, firstY: number, channels: 3 | 4): Float32Array {
  const { data, width: sw, height: sh } = photo;
  const blocky = new Float32Array(sw * sh);
  if (sw < 4 || sh < 4) return blocky;
  const tone = new Float32Array(sw * sh);
  const readTone = () => {
    for (let i = 0, at = 0; i < tone.length; i += 1, at += channels) tone[i] = toneOf(data[at]!, data[at + 1]!, data[at + 2]!);
  };
  readTone();

  const stepOf = (p1: number, p0: number, q0: number, q1: number): number => {
    if (channels === 4 && (data[p1 * 4 + 3] !== 1 || data[p0 * 4 + 3] !== 1 || data[q0 * 4 + 3] !== 1 || data[q1 * 4 + 3] !== 1)) return 0;
    const d = tone[q0]! - tone[p0]!, ad = Math.abs(d);
    if (ad < 0.0018 || ad > 0.052) return 0;
    const iL = Math.abs(tone[p0]! - tone[p1]!), iR = Math.abs(tone[q1]! - tone[q0]!);
    return iL > 0.58 * ad + 0.0025 || iR > 0.58 * ad + 0.0025 ? 0 : d;
  };
  const apply = (p1: number, p0: number, q0: number, q1: number, w: number) => {
    const a1 = p1 * channels, a0 = p0 * channels, b0 = q0 * channels, b1 = q1 * channels;
    for (let c = 0; c < 3; c += 1) {
      const vp1 = data[a1 + c]!, vp0 = data[a0 + c]!, vq0 = data[b0 + c]!, vq1 = data[b1 + c]!;
      const raw = w * (4 * (vq0 - vp0) - (vq1 - vp1)) * 0.125;
      const cap = 0.42 * Math.abs(vq0 - vp0);
      const d = raw > cap ? cap : raw < -cap ? -cap : raw;
      data[a0 + c] = vp0 + d;
      data[b0 + c] = vq0 - d;
      data[a1 + c] = vp1 + 0.35 * d;
      data[b1 + c] = vq1 - 0.35 * d;
    }
    if (w > blocky[p0]!) blocky[p0] = w;
    if (w > blocky[q0]!) blocky[q0] = w;
  };

  for (let x = 1; x < sw - 2; x += 1) {
    if (((firstX + x) & 7) !== 7) continue;
    for (let y = 1; y < sh - 1; y += 1) {
      const r = y * sw, d = stepOf(r + x - 1, r + x, r + x + 1, r + x + 2);
      if (d === 0) continue;
      const dU = stepOf(r - sw + x - 1, r - sw + x, r - sw + x + 1, r - sw + x + 2);
      const dD = stepOf(r + sw + x - 1, r + sw + x, r + sw + x + 1, r + sw + x + 2);
      const ad = Math.abs(d);
      if (!(d * dU > 0 && Math.abs(dU - d) <= 0.85 * ad + 0.004) && !(d * dD > 0 && Math.abs(dD - d) <= 0.85 * ad + 0.004)) continue;
      const dInt = 0.5 * (Math.abs(tone[r + x]! - tone[r + x - 1]!) + Math.abs(tone[r + x + 2]! - tone[r + x + 1]!));
      const w = smoothstep(0.58, 0.1, dInt / (ad + 1e-5)) * smoothstep(0.052, 0.025, ad);
      if (w > 0.05) apply(r + x - 1, r + x, r + x + 1, r + x + 2, w);
    }
  }
  readTone();
  for (let y = 1; y < sh - 2; y += 1) {
    if (((firstY + y) & 7) !== 7) continue;
    const r0 = (y - 1) * sw, r1 = y * sw, r2 = (y + 1) * sw, r3 = (y + 2) * sw;
    for (let x = 1; x < sw - 1; x += 1) {
      const d = stepOf(r0 + x, r1 + x, r2 + x, r3 + x);
      if (d === 0) continue;
      const dL = stepOf(r0 + x - 1, r1 + x - 1, r2 + x - 1, r3 + x - 1);
      const dR = stepOf(r0 + x + 1, r1 + x + 1, r2 + x + 1, r3 + x + 1);
      const ad = Math.abs(d);
      if (!(d * dL > 0 && Math.abs(dL - d) <= 0.85 * ad + 0.004) && !(d * dR > 0 && Math.abs(dR - d) <= 0.85 * ad + 0.004)) continue;
      const dInt = 0.5 * (Math.abs(tone[r1 + x]! - tone[r0 + x]!) + Math.abs(tone[r3 + x]! - tone[r2 + x]!));
      const w = smoothstep(0.58, 0.1, dInt / (ad + 1e-5)) * smoothstep(0.052, 0.025, ad);
      if (w > 0.05) apply(r0 + x, r1 + x, r2 + x, r3 + x, w);
    }
  }
  const tmp = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    const r = y * sw;
    for (let x = 0; x < sw; x += 1) {
      let sum = 0, cnt = 0;
      const x0 = x > 4 ? x - 4 : 0, x1 = x + 4 < sw ? x + 4 : sw - 1;
      for (let k = x0; k <= x1; k += 1) { sum += blocky[r + k]!; cnt += 1; }
      tmp[r + x] = sum / cnt;
    }
  }
  for (let y = 0; y < sh; y += 1) {
    const y0 = y > 4 ? y - 4 : 0, y1 = y + 4 < sh ? y + 4 : sh - 1, r = y * sw;
    for (let x = 0; x < sw; x += 1) {
      let sum = 0, cnt = 0;
      for (let k = y0; k <= y1; k += 1) { sum += tmp[k * sw + x]!; cnt += 1; }
      blocky[r + x] = Math.min(1, (sum / cnt) * 4);
    }
  }
  return blocky;
}

function directionShare(changeAlong: number, changeAcross: number): number {
  const a = changeAlong + 1e-4, b = changeAcross + 1e-4;
  const a2 = a * a, b2 = b * b;
  const share = (b2 * b2) / (a2 * a2 + b2 * b2);
  const t = ((a > b ? a / b : b / a) - DIRECTION_UNSURE) / (DIRECTION_SURE - DIRECTION_UNSURE);
  if (t >= 1) return share;
  return t <= 0 ? 0.5 : 0.5 + (share - 0.5) * t * t * (3 - 2 * t);
}

/** Twice the size less one, each side, operating in perceptual `sqrt(rgb) * alpha` space for both 3 and 4 channels. */
function doubled({ data, width, height }: Picture, channels: 3 | 4): Picture {
  const w = width * 2 - 1;
  const h = height * 2 - 1;
  const out = new Float32Array(w * h * channels);
  const tone = new Float32Array(w * h);
  for (let y = 0, from = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, from += channels) {
      const at = y * 2 * w + x * 2;
      const r = data[from]!, g = data[from + 1]!, b = data[from + 2]!;
      out[at * channels] = r;
      out[at * channels + 1] = g;
      out[at * channels + 2] = b;
      if (channels === 4) out[at * 4 + 3] = data[from + 3]!;
      tone[at] = sqrtToneOf(r, g, b);
    }
  }
  const mirrored = (at: number, size: number) => Math.abs(size - 1 - Math.abs(size - 1 - Math.abs(at)));
  const column = Int32Array.from({ length: w + 6 }, (_, x) => mirrored(x - 3, w));
  const line = Int32Array.from({ length: h + 6 }, (_, y) => mirrored(y - 3, h) * w);

  const draw = (at: number, share: number, a0: number, a1: number, a2: number, a3: number, b0: number, b1: number, b2: number, b3: number) => {
    for (let c = 0; c < channels; c += 1) {
      const p = out[a1 * channels + c]!, q = out[a2 * channels + c]!, r = out[b1 * channels + c]!, s = out[b2 * channels + c]!;
      const along = 9 * (p + q) - out[a0 * channels + c]! - out[a3 * channels + c]!;
      const across = 9 * (r + s) - out[b0 * channels + c]! - out[b3 * channels + c]!;
      const value = (share * along + (1 - share) * across) * 0.0625;
      const least = Math.min(p, q, r, s), most = Math.max(p, q, r, s);
      out[at * channels + c] = value < least ? least : value > most ? most : value;
    }
  };

  for (let y = 1; y < h; y += 2) {
    const r0 = line[y]!, r1 = line[y + 2]!, r2 = line[y + 4]!, r3 = line[y + 6]!;
    for (let x = 1; x < w; x += 2) {
      const c0 = column[x]!, c1 = column[x + 2]!, c2 = column[x + 4]!, c3 = column[x + 6]!;
      const t00 = tone[r0 + c0]!, t01 = tone[r0 + c1]!, t02 = tone[r0 + c2]!, t03 = tone[r0 + c3]!;
      const t10 = tone[r1 + c0]!, t11 = tone[r1 + c1]!, t12 = tone[r1 + c2]!, t13 = tone[r1 + c3]!;
      const t20 = tone[r2 + c0]!, t21 = tone[r2 + c1]!, t22 = tone[r2 + c2]!, t23 = tone[r2 + c3]!;
      const t30 = tone[r3 + c0]!, t31 = tone[r3 + c1]!, t32 = tone[r3 + c2]!, t33 = tone[r3 + c3]!;
      const falling = Math.abs(t00 - t11) + Math.abs(t01 - t12) + Math.abs(t02 - t13)
        + Math.abs(t10 - t21) + Math.abs(t11 - t22) + Math.abs(t12 - t23)
        + Math.abs(t20 - t31) + Math.abs(t21 - t32) + Math.abs(t22 - t33);
      const rising = Math.abs(t01 - t10) + Math.abs(t02 - t11) + Math.abs(t03 - t12)
        + Math.abs(t11 - t20) + Math.abs(t12 - t21) + Math.abs(t13 - t22)
        + Math.abs(t21 - t30) + Math.abs(t22 - t31) + Math.abs(t23 - t32);
      const at = y * w + x;
      draw(at, directionShare(rising, falling), r0 + c3, r1 + c2, r2 + c1, r3 + c0, r0 + c0, r1 + c1, r2 + c2, r3 + c3);
      tone[at] = sqrtToneOf(out[at * channels]!, out[at * channels + 1]!, out[at * channels + 2]!);
    }
  }

  for (let y = 0; y < h; y += 1) {
    const r0 = line[y]!, r1 = line[y + 1]!, r2 = line[y + 2]!, r3 = line[y + 3]!, r4 = line[y + 4]!, r5 = line[y + 5]!, r6 = line[y + 6]!;
    for (let x = 1 - (y & 1); x < w; x += 2) {
      const c0 = column[x]!, c1 = column[x + 1]!, c2 = column[x + 2]!, c3 = column[x + 3]!, c4 = column[x + 4]!, c5 = column[x + 5]!, c6 = column[x + 6]!;
      const level = Math.abs(tone[r1 + c0]! - tone[r1 + c2]!) + Math.abs(tone[r1 + c2]! - tone[r1 + c4]!) + Math.abs(tone[r1 + c4]! - tone[r1 + c6]!)
        + Math.abs(tone[r3 + c0]! - tone[r3 + c2]!) + Math.abs(tone[r3 + c2]! - tone[r3 + c4]!) + Math.abs(tone[r3 + c4]! - tone[r3 + c6]!)
        + Math.abs(tone[r5 + c0]! - tone[r5 + c2]!) + Math.abs(tone[r5 + c2]! - tone[r5 + c4]!) + Math.abs(tone[r5 + c4]! - tone[r5 + c6]!);
      const upright = Math.abs(tone[r0 + c1]! - tone[r2 + c1]!) + Math.abs(tone[r2 + c1]! - tone[r4 + c1]!) + Math.abs(tone[r4 + c1]! - tone[r6 + c1]!)
        + Math.abs(tone[r0 + c3]! - tone[r2 + c3]!) + Math.abs(tone[r2 + c3]! - tone[r4 + c3]!) + Math.abs(tone[r4 + c3]! - tone[r6 + c3]!)
        + Math.abs(tone[r0 + c5]! - tone[r2 + c5]!) + Math.abs(tone[r2 + c5]! - tone[r4 + c5]!) + Math.abs(tone[r4 + c5]! - tone[r6 + c5]!);
      draw(y * w + x, directionShare(level, upright), r3 + c0, r3 + c2, r3 + c4, r3 + c6, r0 + c3, r2 + c3, r4 + c3, r6 + c3);
    }
  }
  return { data: out, width: w, height: h };
}

function catmullRom(x: number): number {
  return x < 1 ? (1.5 * x - 2.5) * x * x + 1 : x < 2 ? ((-0.5 * x + 2.5) * x - 4) * x + 2 : 0;
}

function bSpline(x: number): number {
  return x < 1 ? (0.5 * x - 1) * x * x + 2 / 3 : x < 2 ? (2 - x) ** 3 / 6 : 0;
}

function lanczos3(x: number): number {
  if (x === 0) return 1;
  const r = Math.PI * x;
  return x < 3 ? 3 * Math.sin(r) * Math.sin(r / 3) / (r * r) : 0;
}

interface Weights {
  readonly first: Int32Array;
  readonly begin: Int32Array;
  readonly values: Float32Array;
}

function weightsFor(from: number, to: number, centerOf: (index: number) => number, curve: (distance: number) => number, reach: number, spread: number): Weights {
  const first = new Int32Array(to);
  const begin = new Int32Array(to + 1);
  const values: number[] = [];
  for (let index = 0; index < to; index += 1) {
    const center = Math.max(0, Math.min(from - 1, centerOf(index)));
    const start = Math.max(0, Math.ceil(center - reach * spread));
    const end = Math.min(from - 1, Math.floor(center + reach * spread));
    let sum = 0;
    first[index] = start;
    for (let at = start; at <= end; at += 1) {
      const weight = curve(Math.abs(at - center) / spread);
      values.push(weight);
      sum += weight;
    }
    for (let at = begin[index]!; at < values.length; at += 1) values[at] = values[at]! / sum;
    begin[index + 1] = values.length;
  }
  return { first, begin, values: Float32Array.from(values) };
}

/** Exact area-box downsampling weights matching physical linear-light pixel integration. */
function boxWeightsFor(from: number, to: number, startOffset: number, step: number, fromOffset: number): Weights {
  const first = new Int32Array(to);
  const begin = new Int32Array(to + 1);
  const values: number[] = [];
  const invStep = 1 / step;
  for (let index = 0; index < to; index += 1) {
    const lo = (startOffset + index) * invStep - fromOffset;
    const hi = (startOffset + index + 1) * invStep - fromOffset;
    const start = Math.max(0, Math.floor(lo));
    const end = Math.min(from - 1, Math.ceil(hi) - 1);
    let sum = 0;
    first[index] = start;
    for (let at = start; at <= end; at += 1) {
      const overlap = Math.min(hi, at + 1) - Math.max(lo, at);
      if (overlap > 0) {
        values.push(overlap);
        sum += overlap;
      }
    }
    if (sum > 0) {
      for (let at = begin[index]!; at < values.length; at += 1) values[at] = values[at]! / sum;
    } else {
      first[index] = Math.max(0, Math.min(from - 1, Math.round((lo + hi) * 0.5)));
      values.push(1);
    }
    begin[index + 1] = values.length;
  }
  return { first, begin, values: Float32Array.from(values) };
}

function resampled({ data, width }: Picture, columns: Weights, rows: Weights, channels: 3 | 4): Picture {
  const w = columns.first.length;
  const h = rows.first.length;
  const line = width * channels;
  const tall = new Float32Array(line * h);
  for (let y = 0; y < h; y += 1) {
    const to = tall.subarray(y * line, (y + 1) * line);
    for (let k = rows.begin[y]!, from = rows.first[y]! * line; k < rows.begin[y + 1]!; k += 1, from += line) {
      const weight = rows.values[k]!;
      for (let i = 0; i < line; i += 1) to[i] = to[i]! + data[from + i]! * weight;
    }
  }
  const out = new Float32Array(w * h * channels);
  for (let y = 0, to = 0; y < h; y += 1) {
    const rowBase = y * line;
    for (let x = 0; x < w; x += 1) {
      const begin = columns.begin[x]!, end = columns.begin[x + 1]!;
      for (let c = 0; c < channels; c += 1, to += 1) {
        let sum = 0;
        for (let k = begin, at = rowBase + columns.first[x]! * channels + c; k < end; k += 1, at += channels) {
          sum += tall[at]! * columns.values[k]!;
        }
        out[to] = sum;
      }
    }
  }
  return { data: out, width: w, height: h };
}

/** Holds every pixel of the larger picture between the least and the most the photo has around it, so nothing rings. */
function limiter({ data, width, height }: Picture, columns: Stretch, rows: Stretch, stepX: number, stepY: number, channels: 3 | 4) {
  const least = new Float32Array(data.length);
  const most = new Float32Array(data.length);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - 1) * width, y1 = y * width, y2 = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - 1), x2 = Math.min(width - 1, x + 1);
      for (let c = 0; c < channels; c += 1) {
        const p = data[(y0 + x0) * channels + c]!, q = data[(y0 + x) * channels + c]!, r = data[(y0 + x2) * channels + c]!;
        const s = data[(y1 + x0) * channels + c]!, t = data[(y1 + x) * channels + c]!, u = data[(y1 + x2) * channels + c]!;
        const v = data[(y2 + x0) * channels + c]!, m = data[(y2 + x) * channels + c]!, z = data[(y2 + x2) * channels + c]!;
        least[(y1 + x) * channels + c] = Math.min(p, q, r, s, t, u, v, m, z);
        most[(y1 + x) * channels + c] = Math.max(p, q, r, s, t, u, v, m, z);
      }
    }
  }
  const w = columns.to - columns.from;
  const h = rows.to - rows.from;
  const left = new Int32Array(w);
  const right = new Int32Array(w);
  const mix = new Float32Array(w);
  for (let x = 0; x < w; x += 1) {
    const at = Math.max(0, Math.min(width - 1, (columns.from + x + 0.5) * stepX - 0.5 - columns.first));
    left[x] = Math.floor(at) * channels;
    right[x] = Math.min(width - 1, Math.floor(at) + 1) * channels;
    mix[x] = at - Math.floor(at);
  }
  return (picture: Float32Array) => {
    for (let y = 0, to = 0; y < h; y += 1) {
      const at = Math.max(0, Math.min(height - 1, (rows.from + y + 0.5) * stepY - 0.5 - rows.first));
      const upper = Math.floor(at) * width * channels;
      const lower = Math.min(height - 1, Math.floor(at) + 1) * width * channels;
      const down = at - Math.floor(at);
      for (let x = 0; x < w; x += 1) {
        const across = mix[x]!;
        const a = (1 - across) * (1 - down), b = across * (1 - down), c = (1 - across) * down, d = across * down;
        for (let k = 0; k < channels; k += 1, to += 1) {
          const ia = upper + left[x]! + k, ib = upper + right[x]! + k, ic = lower + left[x]! + k, id = lower + right[x]! + k;
          const low = least[ia]! * a + least[ib]! * b + least[ic]! * c + least[id]! * d;
          const high = most[ia]! * a + most[ib]! * b + most[ic]! * c + most[id]! * d;
          const value = picture[to]!;
          picture[to] = value < low ? low : value > high ? high : value;
        }
      }
    }
  };
}

/** Curvature-guarded along-edge tangent smoothing in perceptual `sqrt(rgb) * alpha` space. */
function smoothAlongEdges(largeSqrt: Float32Array, w: number, h: number, channels: 3 | 4, amount: number): void {
  const tBuf = new Float32Array(w * h);
  for (let i = 0, at = 0; i < tBuf.length; i += 1, at += channels) {
    tBuf[i] = sqrtToneOf(largeSqrt[at]!, largeSqrt[at + 1]!, largeSqrt[at + 2]!);
  }
  const copy = largeSqrt.slice();
  for (let y = 1; y < h - 1; y += 1) {
    const r0 = (y - 1) * w, r1 = y * w, r2 = (y + 1) * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = r1 + x;
      const tgx = (tBuf[i + 1]! - tBuf[i - 1]!) * 0.5;
      const tgy = (tBuf[r2 + x]! - tBuf[r0 + x]!) * 0.5;
      const g2 = tgx * tgx + tgy * tgy;
      if (g2 < 0.0003) continue;
      const g = Math.sqrt(g2);
      const invG2 = 1 / (g2 + 1e-10);
      const tx2 = tgy * tgy * invG2, ty2 = tgx * tgx * invG2, txy = -2 * tgx * tgy * invG2;
      const tc = tBuf[i]!;
      const tut = tx2 * (tBuf[i - 1]! + tBuf[i + 1]! - 2 * tc)
        + txy * (tBuf[r2 + x + 1]! - tBuf[r2 + x - 1]! - tBuf[r0 + x + 1]! + tBuf[r0 + x - 1]!) * 0.25
        + ty2 * (tBuf[r0 + x]! + tBuf[r2 + x]! - 2 * tc);
      if (Math.abs(tut) > 0.45 * g) continue;
      const gate = amount * smoothstep(0.018, 0.06, g);
      const at = i * channels;
      for (let c = 0; c < channels; c += 1) {
        const cc = copy[at + c]!;
        const uxx = copy[(i - 1) * channels + c]! + copy[(i + 1) * channels + c]! - 2 * cc;
        const uyy = copy[(r0 + x) * channels + c]! + copy[(r2 + x) * channels + c]! - 2 * cc;
        const uxy = (copy[(r2 + x + 1) * channels + c]! - copy[(r2 + x - 1) * channels + c]!
          - copy[(r0 + x + 1) * channels + c]! + copy[(r0 + x - 1) * channels + c]!) * 0.25;
        largeSqrt[at + c] = cc + gate * (tx2 * uxx + txy * uxy + ty2 * uyy);
      }
    }
  }
}

/** Converts perceptual `sqrt(rgb) * alpha` into linear premultiplied `rgb * alpha` for physical box downsampling. */
function sqrtToLinearPremul(src: Float32Array, dst: Float32Array, channels: 3 | 4): void {
  if (channels === 3) {
    for (let i = 0; i < src.length; i += 1) dst[i] = signedSquare(src[i]!);
    return;
  }
  for (let at = 0; at < src.length; at += 4) {
    const alpha = src[at + 3]!;
    if (alpha > 1e-4) {
      const inv = 1 / alpha;
      dst[at] = signedSquare(src[at]! * inv) * alpha;
      dst[at + 1] = signedSquare(src[at + 1]! * inv) * alpha;
      dst[at + 2] = signedSquare(src[at + 2]! * inv) * alpha;
    } else {
      dst[at] = 0;
      dst[at + 1] = 0;
      dst[at + 2] = 0;
    }
    dst[at + 3] = alpha;
  }
}

/** Converts linear premultiplied `rgb * alpha` into perceptual `sqrt(rgb) * alpha`. */
function linearPremulToSqrt(src: Float32Array, dst: Float32Array, channels: 3 | 4): void {
  if (channels === 3) {
    for (let i = 0; i < src.length; i += 1) dst[i] = signedSqrt(src[i]!);
    return;
  }
  for (let at = 0; at < src.length; at += 4) {
    const alpha = src[at + 3]!;
    if (alpha > 1e-4) {
      const inv = 1 / alpha;
      dst[at] = signedSqrt(src[at]! * inv) * alpha;
      dst[at + 1] = signedSqrt(src[at + 1]! * inv) * alpha;
      dst[at + 2] = signedSqrt(src[at + 2]! * inv) * alpha;
    } else {
      dst[at] = 0;
      dst[at + 1] = 0;
      dst[at + 2] = 0;
    }
    dst[at + 3] = alpha;
  }
}

/** Hands over the tile row by row: RGBA from `left` to `right`, and the row's place in the larger picture. */
function enlargeTile(
  band: DetailBand,
  plan: Plan,
  rows: Stretch,
  columns: Stretch,
  left: number,
  right: number,
  onRow: (row: Float32Array, line: number) => void,
): void {
  const { width, height, targetWidth, targetHeight, top, bottom, crispness, pixels } = band;
  const values = valuesOfHalf();
  const stepX = width / targetWidth;
  const stepY = height / targetHeight;
  const sw = columns.end - columns.first;
  const sh = rows.end - rows.first;
  const w = columns.to - columns.from;
  const h = rows.to - rows.from;

  let opaque = true;
  let lowest = 0;
  let highest = 1;
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0, at = (y * width + columns.first) * 4; x < sw; x += 1, at += 4) {
      if (pixels[at + 3] !== HALF_ONE) opaque = false;
      for (let c = 0; c < 3; c += 1) {
        const value = values[pixels[at + c]!]!;
        if (value < lowest) lowest = value;
        else if (value > highest) highest = value;
      }
    }
  }
  const channels = opaque ? 3 : 4;
  const photo: Picture = { data: new Float32Array(sw * sh * channels), width: sw, height: sh };
  for (let y = 0, to = 0; y < sh; y += 1) {
    for (let x = 0, at = (y * width + columns.first) * 4; x < sw; x += 1, at += 4, to += channels) {
      const alpha = opaque ? 1 : values[pixels[at + 3]!]!;
      photo.data[to] = values[pixels[at]!]! * alpha;
      photo.data[to + 1] = values[pixels[at + 1]!]! * alpha;
      photo.data[to + 2] = values[pixels[at + 2]!]! * alpha;
      if (!opaque) photo.data[to + 3] = alpha;
    }
  }

  // 1. Clean JPEG 8x8 squares before enlarging (only where all four taps have alpha === 1).
  const blocky = deblockSource(photo, columns.first, rows.first, channels);

  // 2. Perceptual `sqrt(rgb) * alpha` directional doubling and resampling (identical RGB for opaque vs transparent tiles).
  const photoSqrt: Picture = { data: new Float32Array(photo.data.length), width: sw, height: sh };
  linearPremulToSqrt(photo.data, photoSqrt.data, channels);

  let drawn = photoSqrt;
  for (let count = 0; count < plan.doublings; count += 1) drawn = doubled(drawn, channels);
  const finer = 2 ** plan.doublings;
  const onto = (from: number, size: number, step: number, first: number, count: number) => weightsFor(size, count,
    (index) => ((from + index + 0.5) * step - 0.5 - first) * finer,
    step * finer > 1.25 ? lanczos3 : catmullRom, step * finer > 1.25 ? 3 : 2, Math.max(1, step * finer));
  const largeSqrt = resampled(drawn, onto(columns.from, drawn.width, stepX, columns.first, w), onto(rows.from, drawn.height, stepY, rows.first, h), channels).data;
  const limit = limiter(photoSqrt, columns, rows, stepX, stepY, channels);
  limit(largeSqrt);

  // 3. Perceptual-space IBP against exact linear-light box shrink + curvature-guarded tangent smoothing.
  const large = new Float32Array(largeSqrt.length);
  if (plan.corrects) {
    const srcTone = new Float32Array(sw * sh);
    for (let i = 0, at = 0; i < srcTone.length; i += 1, at += channels) {
      srcTone[i] = sqrtToneOf(photoSqrt.data[at]!, photoSqrt.data[at + 1]!, photoSqrt.data[at + 2]!);
    }
    const uw = columns.underEnd - columns.under;
    const uh = rows.underEnd - rows.under;
    const underSqrt = new Float32Array(uw * uh * channels);
    const damp = new Float32Array(uw * uh);
    const line = uw * channels;
    for (let y = 0; y < uh; y += 1) {
      const sy = rows.under - rows.first + y;
      const from = (sy * sw + columns.under - columns.first) * channels;
      underSqrt.set(photoSqrt.data.subarray(from, from + line), y * line);
      const y0 = Math.max(0, sy - 1) * sw, y1 = sy * sw, y2 = Math.min(sh - 1, sy + 1) * sw;
      for (let x = 0; x < uw; x += 1) {
        const sx = columns.under - columns.first + x;
        const x0 = Math.max(0, sx - 1), x2 = Math.min(sw - 1, sx + 1);
        const tLo = Math.min(srcTone[y0 + x0]!, srcTone[y0 + sx]!, srcTone[y0 + x2]!, srcTone[y1 + x0]!, srcTone[y1 + sx]!, srcTone[y1 + x2]!, srcTone[y2 + x0]!, srcTone[y2 + sx]!, srcTone[y2 + x2]!);
        const tHi = Math.max(srcTone[y0 + x0]!, srcTone[y0 + sx]!, srcTone[y0 + x2]!, srcTone[y1 + x0]!, srcTone[y1 + sx]!, srcTone[y1 + x2]!, srcTone[y2 + x0]!, srcTone[y2 + sx]!, srcTone[y2 + x2]!);
        const calm = 1 - smoothstep(0.012, 0.05, tHi - tLo);
        damp[y * uw + x] = Math.max(0.35, 1 - 0.25 * calm - 0.35 * blocky[y1 + sx]!);
      }
    }
    const shrinkX = boxWeightsFor(w, uw, columns.under, stepX, columns.from);
    const shrinkY = boxWeightsFor(h, uh, rows.under, stepY, rows.from);
    const grow = (size: number, count: number, from: number, step: number, start: number) =>
      weightsFor(size, count, (index) => (from + index + 0.5) * step - 0.5 - start, bSpline, 2, 0.9);
    const growX = grow(uw, w, columns.from, stepX, columns.under);
    const growY = grow(uh, h, rows.from, stepY, rows.under);
    const rounds = (plan.doublings === 0 ? 1 : 2) + (crispness < 0.2 ? 0 : crispness > 0.75 ? 2 : 1);
    const share = 0.56 + 0.36 * crispness;
    const missingSqrt = new Float32Array(uw * uh * channels);
    for (let round = 0; round < rounds; round += 1) {
      sqrtToLinearPremul(largeSqrt, large, channels);
      const missingLin = resampled({ data: large, width: w, height: h }, shrinkX, shrinkY, channels).data;
      linearPremulToSqrt(missingLin, missingSqrt, channels);
      for (let i = 0, at = 0; i < uw * uh; i += 1, at += channels) {
        const g = damp[i]!;
        for (let c = 0; c < channels; c += 1) missingSqrt[at + c] = (underSqrt[at + c]! - missingSqrt[at + c]!) * g;
      }
      const added = resampled({ data: missingSqrt, width: uw, height: uh }, growX, growY, channels).data;
      for (let i = 0; i < largeSqrt.length; i += 1) largeSqrt[i] = largeSqrt[i]! + share * added[i]!;
      limit(largeSqrt);
    }
    if (plan.doublings > 0) {
      const tangAmt = plan.doublings === 1 ? 0.15 : 0.22;
      for (let pass = 0; pass < 2; pass += 1) {
        smoothAlongEdges(largeSqrt, w, h, channels, tangAmt);
        limit(largeSqrt);
      }
    }
  }

  // Convert perceptual `sqrt(rgb) * alpha` back to straight linear RGB (and alpha when !opaque).
  if (opaque) {
    for (let i = 0; i < large.length; i += 1) large[i] = Math.min(highest, Math.max(lowest, signedSquare(largeSqrt[i]!)));
  } else {
    for (let y = 0, at = 0; y < h; y += 1) {
      const nearestRow = Math.min(height - 1, Math.floor((rows.from + y + 0.5) * stepY)) - rows.first;
      for (let x = 0; x < w; x += 1, at += 4) {
        const alpha = largeSqrt[at + 3]!;
        large[at + 3] = alpha;
        if (alpha > 1e-4) {
          const inv = 1 / alpha;
          for (let c = at; c < at + 3; c += 1) {
            large[c] = Math.min(highest, Math.max(lowest, signedSquare(largeSqrt[c]! * inv)));
          }
          continue;
        }
        const nearest = (nearestRow * width + Math.min(width - 1, Math.floor((columns.from + x + 0.5) * stepX))) * 4;
        for (let c = 0; c < 3; c += 1) large[at + c] = values[pixels[nearest + c]!]!;
      }
    }
  }

  // 4. Halo-free per-channel-clamped local-range tone finish.
  const tone = new Float32Array(w * h);
  for (let i = 0, at = 0; i < tone.length; i += 1, at += channels) tone[i] = toneOf(large[at]!, large[at + 1]!, large[at + 2]!);
  const strength = 2.2 * (0.06 + 0.74 * crispness);
  const grain = 0.0125 - 0.005 * crispness;
  const row = new Float32Array((right - left) * 4);
  for (let line = top; line < bottom; line += 1) {
    const y = line - rows.from;
    const sy = Math.min(sh - 1, Math.max(0, Math.round((line + 0.5) * stepY - 0.5 - rows.first)));
    const r0 = Math.max(0, y - 1) * w, r1 = y * w, r2 = Math.min(h - 1, y + 1) * w;
    for (let to = 0, x = left - columns.from; to < row.length; to += 4, x += 1) {
      const x0 = Math.max(0, x - 1), x2 = Math.min(w - 1, x + 1);
      const sx = Math.min(sw - 1, Math.max(0, Math.round((columns.from + x + 0.5) * stepX - 0.5 - columns.first)));
      const blk = blocky[sy * sw + sx]!;
      const at = (r1 + x) * channels;
      const alpha = opaque ? 1 : large[at + 3]!;
      const center = tone[r1 + x]!;
      const a = tone[r0 + x0]!, b = tone[r0 + x]!, c = tone[r0 + x2]!, d = tone[r1 + x0]!, e = tone[r1 + x2]!;
      const f = tone[r2 + x0]!, g = tone[r2 + x]!, i = tone[r2 + x2]!;
      const least = Math.min(center, a, b, c, d, e, f, g, i), most = Math.max(center, a, b, c, d, e, f, g, i);
      const stands = center - (4 * center + 2 * (b + d + e + g) + a + c + f + i) * 0.0625;
      const beyond = Math.abs(stands) - (grain + 0.005 * blk);
      let gain = 1;
      if (beyond > 0 && most - least > 0.016 && center > 1e-4 && alpha > 0.5) {
        const amount = strength * (1 - 0.4 * blk) * Math.min(1, (alpha - 0.5) / 0.45) * (1 - 0.3 * Math.min(1, most - least));
        const wanted = center + (stands > 0 ? amount : -amount) * beyond;
        gain = (Math.min(most, Math.max(least, wanted)) / center) ** 2;
      }
      if (gain !== 1) {
        for (let k = 0; k < 3; k += 1) {
          const v = large[at + k]! * gain;
          const cLo = Math.min(large[(r0 + x0) * channels + k]!, large[(r0 + x) * channels + k]!, large[(r0 + x2) * channels + k]!,
            large[(r1 + x0) * channels + k]!, large[at + k]!, large[(r1 + x2) * channels + k]!,
            large[(r2 + x0) * channels + k]!, large[(r2 + x) * channels + k]!, large[(r2 + x2) * channels + k]!);
          const cHi = Math.max(large[(r0 + x0) * channels + k]!, large[(r0 + x) * channels + k]!, large[(r0 + x2) * channels + k]!,
            large[(r1 + x0) * channels + k]!, large[at + k]!, large[(r1 + x2) * channels + k]!,
            large[(r2 + x0) * channels + k]!, large[(r2 + x) * channels + k]!, large[(r2 + x2) * channels + k]!);
          row[to + k] = Math.min(highest, Math.max(lowest, v < cLo ? cLo : v > cHi ? cHi : v));
        }
      } else {
        row[to] = Math.min(highest, Math.max(lowest, large[at]!));
        row[to + 1] = Math.min(highest, Math.max(lowest, large[at + 1]!));
        row[to + 2] = Math.min(highest, Math.max(lowest, large[at + 2]!));
      }
      row[to + 3] = alpha;
    }
    onRow(row, line);
  }
}
