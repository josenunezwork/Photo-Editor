/**
 * Image Size's Detail: a larger photo with clean edges, made without a model.
 * 1. Doubling that follows an edge along 0°, 45°, 90° or 135° (directional cubic convolution, Zhou, Shen and Dong 2012).
 * 2. Correction until the larger picture, shrunk back, is the photo again.
 * 3. Sharpening that never leaves the tones around a pixel, so no edge gets a halo; grain, sky and skin are left alone.
 * It works in linear light on the half floats a layer holds, so a 16-bit photo keeps its depth, and in bands of rows,
 * so the whole larger picture is never in memory.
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
/** Below this nothing is gained by doubling first; above twice this it is done twice. */
const DOUBLE_FROM = 1.35;
/** Above this the correction finds next to nothing, and costs time. */
const CORRECT_UP_TO = 8;
/** How far a tile is worked out past its edge, so that both sides of a seam come to the same pixels: in pixels of the photo, and at most in pixels of the larger picture. */
const MARGIN = 18;
const MARGIN_UNDOUBLED = 12;
const LARGEST_MARGIN = 64;
/** What the curves need of the photo beyond the pixels right under a tile. */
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

/** Tone as the eye steps through it, near enough for finding edges. */
function toneOf(r: number, g: number, b: number): number {
  return 0.299 * Math.sqrt(r > 0 ? r : 0) + 0.587 * Math.sqrt(g > 0 ? g : 0) + 0.114 * Math.sqrt(b > 0 ? b : 0);
}

interface Plan {
  readonly doublings: number;
  readonly corrects: boolean;
}

function planFor({ width, height, targetWidth, targetHeight }: Omit<DetailBand, 'pixels'>): Plan {
  const least = Math.min(targetWidth / width, targetHeight / height);
  const most = Math.max(targetWidth / width, targetHeight / height);
  return { doublings: least > 2 * DOUBLE_FROM ? 2 : least > DOUBLE_FROM ? 1 : 0, corrects: most <= CORRECT_UP_TO };
}

/** What one stretch of the larger picture is made from, along one side. */
interface Stretch {
  /** The stretch with its margins, in the larger picture. */
  readonly from: number;
  readonly to: number;
  /** The photo's pixels right under it. */
  readonly under: number;
  readonly underEnd: number;
  /** Those with the ones the curves reach for. */
  readonly first: number;
  readonly end: number;
}

function stretchOf(start: number, stop: number, source: number, target: number, { doublings, corrects }: Plan): Stretch {
  const margin = corrects ? Math.min(LARGEST_MARGIN, Math.ceil((doublings > 0 ? MARGIN : MARGIN_UNDOUBLED) * target / source)) : 4;
  const from = Math.max(0, start - margin);
  const to = Math.min(target, stop + margin);
  const under = Math.max(0, Math.floor((from + 0.5) * source / target - 0.5));
  const underEnd = Math.min(source, Math.ceil((to - 0.5) * source / target - 0.5) + 1);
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

/**
 * How much of the estimate along the first of two crossing directions to take, from the change of tone across each.
 * A line or an edge changes far more one way than the other. Where the two are alike (cloth, grain, stucco) both count
 * the same: choosing between them pixel by pixel draws curls that are not in the photo.
 */
function directionShare(changeAlong: number, changeAcross: number): number {
  const a = changeAlong + 1e-4, b = changeAcross + 1e-4;
  const a2 = a * a, b2 = b * b;
  const share = (b2 * b2) / (a2 * a2 + b2 * b2);
  const t = ((a > b ? a / b : b / a) - DIRECTION_UNSURE) / (DIRECTION_SURE - DIRECTION_UNSURE);
  if (t >= 1) return share;
  return t <= 0 ? 0.5 : 0.5 + (share - 0.5) * t * t * (3 - 2 * t);
}

interface Picture {
  readonly data: Float32Array;
  readonly width: number;
  readonly height: number;
}

/** Twice the size less one, each side: every pixel stays, and the ones between are drawn along the edges. */
function doubled({ data, width, height }: Picture, channels: 3 | 4): Picture {
  const w = width * 2 - 1;
  const h = height * 2 - 1;
  const out = new Float32Array(w * h * channels);
  const tone = new Float32Array(w * h);
  for (let y = 0, from = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, from += channels) {
      const at = y * 2 * w + x * 2;
      for (let c = 0; c < channels; c += 1) out[at * channels + c] = data[from + c]!;
      tone[at] = toneOf(data[from]!, data[from + 1]!, data[from + 2]!);
    }
  }
  // Three past either edge, mirrored: held at the edge instead, a pixel would count itself before it is drawn.
  const mirrored = (at: number, size: number) => Math.abs(size - 1 - Math.abs(size - 1 - Math.abs(at)));
  const column = Int32Array.from({ length: w + 6 }, (_, x) => mirrored(x - 3, w));
  const line = Int32Array.from({ length: h + 6 }, (_, y) => mirrored(y - 3, h) * w);

  /** Draws one pixel between two pairs of neighbours: `a` lies along the first direction, `b` along the second. */
  const draw = (at: number, share: number, a0: number, a1: number, a2: number, a3: number, b0: number, b1: number, b2: number, b3: number) => {
    for (let c = 0; c < channels; c += 1) {
      const p = out[a1 * channels + c]!, q = out[a2 * channels + c]!, r = out[b1 * channels + c]!, s = out[b2 * channels + c]!;
      const along = 9 * (p + q) - out[a0 * channels + c]! - out[a3 * channels + c]!;
      const across = 9 * (r + s) - out[b0 * channels + c]! - out[b3 * channels + c]!;
      const value = (share * along + (1 - share) * across) * 0.0625;
      // Never past the four neighbours: an overshoot next to black shows as a dark rim.
      const least = Math.min(p, q, r, s), most = Math.max(p, q, r, s);
      out[at * channels + c] = value < least ? least : value > most ? most : value;
    }
  };

  // The middle of every four pixels, from their two diagonals.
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
      tone[at] = toneOf(out[at * channels]!, out[at * channels + 1]!, out[at * channels + 2]!);
    }
  }

  // The pixels still missing, each between two of the photo's own and two of the middles just drawn.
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

/** Which pixels each new pixel is made from along one side, and how much of each. */
interface Weights {
  readonly first: Int32Array;
  /** Where the weights of each new pixel begin in `values`; one entry more than there are pixels. */
  readonly begin: Int32Array;
  readonly values: Float32Array;
}

/** `centerOf` is where a new pixel lies among the old ones; `spread` widens the curve when the picture shrinks. */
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
    for (let at = begin[index]!; at < values.length; at += 1) values[at]! /= sum;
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
      for (let i = 0; i < line; i += 1) to[i]! += data[from + i]! * weight;
    }
  }
  const out = new Float32Array(w * h * channels);
  for (let y = 0, to = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const begin = columns.begin[x]!, end = columns.begin[x + 1]!, from = y * line + columns.first[x]! * channels;
      for (let c = 0; c < channels; c += 1, to += 1) {
        let sum = 0;
        for (let k = begin, at = from + c; k < end; k += 1, at += channels) sum += tall[at]! * columns.values[k]!;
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

/** Hands over the tile row by row: RGBA from `left` to `right`, and the row's place in the larger picture. */
function enlargeTile(band: DetailBand, plan: Plan, rows: Stretch, columns: Stretch, left: number, right: number, onRow: (row: Float32Array, line: number) => void): void {
  const { width, height, targetWidth, targetHeight, top, bottom, crispness, pixels } = band;
  const values = valuesOfHalf();
  const stepX = width / targetWidth;
  const stepY = height / targetHeight;
  const sw = columns.end - columns.first;
  const sh = rows.end - rows.first;
  const w = columns.to - columns.from;
  const h = rows.to - rows.from;

  let opaque = true;
  // Tones above 1 occur only in a photo that holds them; sharpening may not make new ones.
  let lowest = 0;
  let highest = 1;
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0, at = (y * width + columns.first) * 4; x < sw; x += 1, at += 4) {
      if (pixels[at + 3] !== HALF_ONE) opaque = false;
      for (let c = 0; c < 3; c += 1) {
        const value = values[pixels[at + c]!]!;
        if (value < lowest) lowest = value; else if (value > highest) highest = value;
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

  let drawn = photo;
  for (let count = 0; count < plan.doublings; count += 1) drawn = doubled(drawn, channels);
  const finer = 2 ** plan.doublings;
  const onto = (from: number, size: number, step: number, first: number, count: number) => weightsFor(size, count,
    (index) => ((from + index + 0.5) * step - 0.5 - first) * finer,
    step * finer > 1.25 ? lanczos3 : catmullRom, step * finer > 1.25 ? 3 : 2, Math.max(1, step * finer));
  const large = resampled(drawn, onto(columns.from, drawn.width, stepX, columns.first, w), onto(rows.from, drawn.height, stepY, rows.first, h), channels).data;
  const limit = limiter(photo, columns, rows, stepX, stepY, channels);
  limit(large);
  if (plan.corrects) correct(large, photo, columns, rows, stepX, stepY, channels, plan.doublings, crispness, limit);

  if (!opaque) {
    for (let y = 0, at = 0; y < h; y += 1) {
      const nearestRow = Math.min(height - 1, Math.floor((rows.from + y + 0.5) * stepY)) - rows.first;
      for (let x = 0; x < w; x += 1, at += 4) {
        const alpha = large[at + 3]!;
        if (alpha > 1e-4) {
          for (let c = at; c < at + 3; c += 1) large[c] = Math.min(highest, Math.max(lowest, large[c]! / alpha));
          continue;
        }
        // The color under clear pixels comes back when a mask or an eraser is undone, so it is kept.
        const nearest = (nearestRow * width + Math.min(width - 1, Math.floor((columns.from + x + 0.5) * stepX))) * 4;
        for (let c = 0; c < 3; c += 1) large[at + c] = values[pixels[nearest + c]!]!;
      }
    }
  }

  const tone = new Float32Array(w * h);
  for (let i = 0, at = 0; i < tone.length; i += 1, at += channels) tone[i] = toneOf(large[at]!, large[at + 1]!, large[at + 2]!);
  const strength = 2.4 * (0.06 + 0.74 * crispness);
  const grain = 0.012 - 0.005 * crispness;
  const row = new Float32Array((right - left) * 4);
  for (let line = top; line < bottom; line += 1) {
    const y = line - rows.from;
    const r0 = Math.max(0, y - 1) * w, r1 = y * w, r2 = Math.min(h - 1, y + 1) * w;
    for (let to = 0, x = left - columns.from; to < row.length; to += 4, x += 1) {
      const x0 = Math.max(0, x - 1), x2 = Math.min(w - 1, x + 1);
      const at = (r1 + x) * channels;
      const alpha = opaque ? 1 : large[at + 3]!;
      const center = tone[r1 + x]!;
      const a = tone[r0 + x0]!, b = tone[r0 + x]!, c = tone[r0 + x2]!, d = tone[r1 + x0]!, e = tone[r1 + x2]!;
      const f = tone[r2 + x0]!, g = tone[r2 + x]!, i = tone[r2 + x2]!;
      const least = Math.min(center, a, b, c, d, e, f, g, i), most = Math.max(center, a, b, c, d, e, f, g, i);
      const stands = center - (4 * center + 2 * (b + d + e + g) + a + c + f + i) * 0.0625;
      const beyond = Math.abs(stands) - grain;
      let gain = 1;
      if (beyond > 0 && most - least > 0.015 && center > 1e-4 && alpha > 0.5) {
        const amount = strength * Math.min(1, (alpha - 0.5) / 0.45) * (1 - 0.3 * Math.min(1, most - least));
        const wanted = center + (stands > 0 ? amount : -amount) * beyond;
        gain = (Math.min(most, Math.max(least, wanted)) / center) ** 2;
      }
      row[to] = Math.min(highest, Math.max(lowest, large[at]! * gain));
      row[to + 1] = Math.min(highest, Math.max(lowest, large[at + 1]! * gain));
      row[to + 2] = Math.min(highest, Math.max(lowest, large[at + 2]! * gain));
      row[to + 3] = alpha;
    }
    onRow(row, line);
  }
}

/** Shrinks the larger picture back, compares it with the photo and adds what is missing, a few times. */
function correct(large: Float32Array, photo: Picture, columns: Stretch, rows: Stretch, stepX: number, stepY: number,
  channels: 3 | 4, doublings: number, crispness: number, limit: (picture: Float32Array) => void): void {
  const w = columns.to - columns.from;
  const h = rows.to - rows.from;
  const under: Picture = { data: new Float32Array((columns.underEnd - columns.under) * (rows.underEnd - rows.under) * channels),
    width: columns.underEnd - columns.under, height: rows.underEnd - rows.under };
  const line = under.width * channels;
  for (let y = 0; y < under.height; y += 1) {
    const from = ((rows.under - rows.first + y) * photo.width + columns.under - columns.first) * channels;
    under.data.set(photo.data.subarray(from, from + line), y * line);
  }
  const shrink = (size: number, count: number, start: number, step: number, from: number) => weightsFor(size, count,
    (index) => (start + index + 0.5) / step - 0.5 - from, bSpline, 2, Math.max(1, 1 / step) * 0.5);
  const grow = (size: number, count: number, from: number, step: number, start: number) => weightsFor(size, count,
    (index) => (from + index + 0.5) * step - 0.5 - start, bSpline, 2, 1);
  const shrinkX = shrink(w, under.width, columns.under, stepX, columns.from);
  const shrinkY = shrink(h, under.height, rows.under, stepY, rows.from);
  const growX = grow(under.width, w, columns.from, stepX, columns.under);
  const growY = grow(under.height, h, rows.from, stepY, rows.under);
  const rounds = (doublings === 0 ? 1 : 2) + (crispness < 0.2 ? 0 : doublings > 0 && crispness > 0.75 ? 2 : 1);
  const share = 0.55 + 0.3 * crispness;
  for (let round = 0; round < rounds; round += 1) {
    const missing = resampled({ data: large, width: w, height: h }, shrinkX, shrinkY, channels);
    for (let i = 0; i < missing.data.length; i += 1) missing.data[i] = under.data[i]! - missing.data[i]!;
    const added = resampled(missing, growX, growY, channels).data;
    for (let i = 0; i < large.length; i += 1) large[i]! += share * added[i]!;
    limit(large);
  }
}
