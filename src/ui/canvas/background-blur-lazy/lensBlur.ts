import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { softnessOfRow, type BlurPhoto, type Depth } from './groundLine';

// The photo as a lens with a wide opening would have taken it: behind the thing in focus every point becomes a round disc.
// The thing takes no part in it. Its pixels are left out of every disc, so none of its color runs into the background, and
// along its edge it is laid over the soft background with its own colors, without the old background in them.

/** The widest disc's radius against the photo's longer side. */
const WIDEST = 0.028;
/** A disc is drawn at the size at which its radius is between this many pixels and twice as many. */
const DRAWN_AT = 8;
/** Within this share of the longer side from the thing lie its stray hairs, which the finder missed: these pixels hardly count in a disc, unless there are no others. */
const STRAY = 0.01, STRAY_COUNTS = 0.03;
/** Up to `HAZE` the finder's doubt counts as background, from `WHOLE` on as the thing. */
const HAZE = 10, WHOLE = 245;
/** Doubt further than this share of the longer side from the outline is no hair and no gap: there the thing is whole. */
const HAIR = 0.02;
/** A hole smaller than a square of this share is a glint on a cheek or a dot on a dress, not something one sees through; a piece as small beside the thing is a crumb. */
const HOLE = 0.012;
/**
 * Lamps and glints are far brighter than a photo can store. One whose three channels all reach `GLINT` counts up to `BRIGHTER`
 * times more, so that its disc is seen. Sunlit fur or a red sign is no lamp: its lowest channel still tells the truth.
 */
const GLINT = 225, BRIGHTER = 9;
/** Beside the background's own pixels the guessed ones under the thing count for this much. */
const GUESSED = 0.0005;
/** A square with less than this of the background's own is told by what lies around it. */
const ENOUGH = 0.02;
/** Next to the thing, a background with less fine detail than `PLAIN`, in steps of 255 beyond its grain, stays as it is: a lens would change nothing there but cut stray hairs off. From `BUSY` on the finder decides alone. */
const PLAIN = 2, BUSY = 6;
/** How far from the thing that holds, as a share of the longer side. */
const BESIDE = 0.05;

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
const CODES = Float32Array.from({ length: 65537 }, (_, step) => linearToSrgbChannel(step / 65536) * 255);

/** One size of the background alone: linear light, and how much of each pixel is the background's own. */
interface Level { readonly width: number; readonly height: number; readonly data: Float32Array }

/** Something that changes slowly over the photo, told for squares of it. */
interface Coarse { readonly data: Float32Array; readonly width: number; readonly height: number }

export interface BlurSource {
  readonly photo: BlurPhoto;
  /** How much each pixel counts in a disc: 0 where it shows the thing, 1 close to it, 2 where it is the background's own. */
  readonly counts: Uint8Array;
  /** Halved again and again; the first has half the photo's size. */
  readonly levels: readonly Level[];
  /** How much more a lamp counts there. */
  readonly glints: Coarse;
  /** How much of the photo stays as it is next to the thing, 0 to 1. */
  readonly stays: Coarse;
  /** The photo's grain, in steps of 255. */
  readonly grain: number;
}

/** 1 within `reach` pixels to all sides of anything that is not 0. */
function widest(from: Uint8Array, width: number, height: number, reach: number): Uint8Array {
  const across = new Uint8Array(from.length), out = new Uint8Array(from.length), row = new Int32Array(width);
  for (let y = 0; y < height; y += 1) {
    const at = y * width;
    let last = -Infinity;
    for (let x = 0; x < width; x += 1) { if (from[at + x]) last = x; if (x - last <= reach) across[at + x] = 1; }
    last = Infinity;
    for (let x = width - 1; x >= 0; x -= 1) { if (from[at + x]) last = x; if (last - x <= reach) across[at + x] = 1; }
  }
  row.fill(-1 << 24);
  for (let y = 0; y < height; y += 1) for (let x = 0, at = y * width; x < width; x += 1, at += 1) {
    if (across[at]) row[x] = y;
    if (y - row[x]! <= reach) out[at] = 1;
  }
  row.fill(1 << 24);
  for (let y = height - 1; y >= 0; y -= 1) for (let x = 0, at = y * width; x < width; x += 1, at += 1) {
    if (across[at]) row[x] = y;
    if (row[x]! - y <= reach) out[at] = 1;
  }
  return out;
}

/** The thing as the finder meant it: no haze around it, no crumbs beside it, no small holes, no doubt in its middle. */
function settled({ height, sharp, width }: BlurPhoto): Uint8Array {
  const longer = Math.max(width, height), step = Math.ceil(longer / 1500), w = Math.ceil(width / step), h = Math.ceil(height / step);
  const solid = new Uint8Array(w * h);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (sharp[y * width + x]! >= 128) solid[Math.floor(y / step) * w + Math.floor(x / step)] = 1;
  const small = (mask: Uint8Array): Uint8Array => {
    const { components, labels } = labelComponents(mask, w, h), few = new Set(components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels < (HOLE * longer / step) ** 2).map(({ id }) => id));
    return widest(Uint8Array.from(labels, (label) => few.has(label) ? 1 : 0), w, h, 1);
  };
  const holes = small(solid.map((value) => 1 - value)), crumbs = small(solid);
  const whole = sharp.map((value, at) => {
    const cell = Math.floor(Math.floor(at / width) / step) * w + Math.floor(at % width / step);
    return holes[cell] ? 255 : crumbs[cell] ? 0 : value;
  });
  const outside = whole.map((value) => value <= HAZE ? 1 : 0), beside = widest(outside, width, height, Math.max(3, Math.round(longer * HAIR)));
  return whole.map((value, at) => !beside[at] ? 255 : Math.min(255, Math.max(0, Math.round((value - HAZE) * 255 / (WHOLE - HAZE)))));
}

/** How strongly the photo's finest detail varies where nothing is to be seen: its grain. */
function grainOf({ height, rgba, width }: BlurPhoto): number {
  const block = 12, found: number[] = [];
  const across = Math.max(block, Math.floor(width / 40)), down = Math.max(block, Math.floor(height / 40));
  for (let top = 1; top + block < height; top += down) for (let left = 1; left + block < width; left += across) {
    let sum = 0;
    for (let y = top; y < top + block; y += 1) for (let x = left; x < left + block; x += 1) {
      const at = (y * width + x) * 4 + 1;
      sum += (rgba[at]! - (rgba[at - 4]! + rgba[at + 4]! + rgba[at - width * 4]! + rgba[at + width * 4]!) / 4) ** 2;
    }
    found.push(Math.sqrt(sum / (block * block) * 0.8));
  }
  return found.sort((a, b) => a - b)[Math.floor(found.length * 0.2)] ?? 0;
}

/** Everything about a photo that stays the same while the person moves the sliders. Null when there is no background. */
export function readBackground(found: BlurPhoto): BlurSource | null {
  const steps = readBackgroundInSteps(found);
  for (;;) { const step = steps.next(); if (step.done) return step.value; }
}

/** The same with pauses in between, so that something quicker can be done before it goes on. */
export function* readBackgroundInSteps(found: BlurPhoto): Generator<undefined, BlurSource | null> {
  const { height, rgba, width } = found, longer = Math.max(width, height), sharp = settled(found), photo = { ...found, sharp };
  yield;
  const near = widest(sharp.map((value) => value > 0 ? 1 : 0), width, height, Math.ceil(longer * STRAY));
  yield;
  const counts = near.map((value, at) => sharp[at]! > 0 || rgba[at * 4 + 3]! < 255 ? 0 : value ? 1 : 2);
  if (!counts.includes(2)) return null;
  yield;
  const grain = grainOf(photo);
  yield;
  const glints = findGlints(photo, counts);
  yield;
  const levels: Level[] = [firstLevel(photo, counts, glints)];
  yield;
  while (Math.max(levels.at(-1)!.width, levels.at(-1)!.height) > 1) levels.push(halved(levels.at(-1)!));
  yield;
  fillUnderThing(levels);
  yield;
  return { photo, counts, levels, glints, grain, stays: whatStays(photo, counts) };
}

/** Where the background next to the thing is plain, so that what stands out there can only be the thing's own hair. */
function whatStays({ height, rgba, sharp, width }: BlurPhoto, counts: Uint8Array): Coarse {
  // Compared over about the size of a disc: a horizon or a far tree has to count, not only its finest detail.
  const step = Math.max(2, Math.round(Math.max(width, height) / 160)), w = Math.ceil(width / step), h = Math.ceil(height / step), off = step;
  const bins = 64, detail = new Uint16Array(w * h * bins), thing = new Uint8Array(w * h);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (sharp[y * width + x]! >= 128) thing[Math.floor(y / step) * w + Math.floor(x / step)] = 1;
  for (let y = off; y < height - off; y += 2) for (let x = off; x < width - off; x += 2) {
    const at = y * width + x;
    // Next to the thing its own hairs would be measured.
    if (counts[at] !== 2) continue;
    const change = Math.abs(rgba[at * 4 + 1]! - (rgba[(at - off) * 4 + 1]! + rgba[(at + off) * 4 + 1]! + rgba[(at - off * width) * 4 + 1]! + rgba[(at + off * width) * 4 + 1]!) / 4);
    detail[(Math.floor(y / step) * w + Math.floor(x / step)) * bins + Math.min(bins - 1, Math.round(change * 4))]! += 1;
  }
  const busy = Float32Array.from({ length: w * h }, (_, cell) => {
    const x = cell % w, y = (cell - x) / w, around = new Float64Array(bins);
    let count = 0;
    for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u += 1) {
      for (let bin = 0; bin < bins; bin += 1) { const many = detail[(v * w + u) * bins + bin]!; around[bin]! += many; count += many; }
    }
    let bin = 0;
    for (let sum = around[0]!; sum < count * 0.8 && bin < bins - 1;) sum += around[bin += 1]!;
    return count ? bin / 4 : NaN;
  });
  // The calmest part of the photo shows how much of this is only its grain.
  const calm = busy.filter((value) => !Number.isNaN(value)).sort(), grain = calm[Math.floor(calm.length * 0.1)] ?? 0, beside = widest(thing, w, h, Math.ceil(160 * BESIDE));
  let data = busy.map((value) => (BUSY - (value - grain)) / (BUSY - PLAIN)).map((value) => Number.isNaN(value) ? value : Math.min(1, Math.max(0, value)));
  // Between the hairs and under the thing it is as plain as the nearest place where that could be told.
  for (let turns = Math.max(w, h); turns > 0 && data.some(Number.isNaN); turns -= 1) data = data.map((value, cell) => Number.isNaN(value) ? knownAround(data, w, h, cell) : value);
  return { data: smoothed(smoothed(data.map((value, cell) => beside[cell] ? value || 0 : 0), w, h, 2), w, h, 2), width: w, height: h };
}

/** The mean of the known values next to a cell, or NaN. */
function knownAround(data: Float32Array, width: number, height: number, cell: number): number {
  const x = cell % width, y = (cell - x) / width;
  let count = 0, sum = 0;
  for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) {
    const value = data[v * width + u]!;
    if (!Number.isNaN(value)) { count += 1; sum += value; }
  }
  return count ? sum / count : NaN;
}

/** Each value the mean of those within `reach`. */
function smoothed(from: Float32Array, width: number, height: number, reach: number): Float32Array {
  return from.map((_, at) => {
    const x = at % width, y = (at - x) / width;
    let count = 0, sum = 0;
    for (let v = Math.max(0, y - reach); v <= Math.min(height - 1, y + reach); v += 1) for (let u = Math.max(0, x - reach); u <= Math.min(width - 1, x + reach); u += 1) { count += 1; sum += from[v * width + u]!; }
    return sum / count;
  });
}

/** Which lights are small enough to become discs: around a large bright area, a window or the sky, nothing counts for more. */
function findGlints({ height, rgba, width }: BlurPhoto, counts: Uint8Array): Coarse {
  const step = Math.max(1, Math.round(Math.max(width, height) / 160)), w = Math.ceil(width / step), h = Math.ceil(height / step);
  const bright = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let count = 0, sum = 0;
    for (let v = y * step; v < Math.min(height, (y + 1) * step); v += 2) for (let u = x * step; u < Math.min(width, (x + 1) * step); u += 2) {
      const at = v * width + u;
      if (!counts[at]) continue;
      count += 1;
      if (Math.min(rgba[at * 4]!, rgba[at * 4 + 1]!, rgba[at * 4 + 2]!) >= GLINT) sum += 1;
    }
    bright[y * w + x] = count ? sum / count : 0;
  }
  return { data: smoothed(bright, w, h, 6).map((share) => Math.max(0, 1 - share / 0.2) * (BRIGHTER - 1)), width: w, height: h };
}

/** One row of the photo's background: the color times how much it counts, and how much it counts, one channel after the other. */
function photoRow({ counts, glints, photo: { height, rgba, width } }: Pick<BlurSource, 'counts' | 'glints' | 'photo'>, y: number, out: Float32Array): void {
  const glintRow = Math.min(glints.height - 1, Math.floor(y / height * glints.height)) * glints.width;
  for (let x = 0; x < width; x += 1) {
    const at = y * width + x;
    if (!counts[at]) { out[x] = out[width + x] = out[width * 2 + x] = out[width * 3 + x] = 0; continue; }
    const r = rgba[at * 4]!, g = rgba[at * 4 + 1]!, b = rgba[at * 4 + 2]!, least = Math.min(r, g, b);
    // A bright hair is no lamp.
    if (counts[at] === 1) {
      out[x] = LINEAR[r]! * STRAY_COUNTS;
      out[width + x] = LINEAR[g]! * STRAY_COUNTS;
      out[width * 2 + x] = LINEAR[b]! * STRAY_COUNTS;
      out[width * 3 + x] = STRAY_COUNTS;
      continue;
    }
    const more = least < GLINT ? 1 : 1 + glints.data[glintRow + Math.min(glints.width - 1, Math.floor(x / width * glints.width))]! * (least - GLINT) / (255 - GLINT);
    out[x] = LINEAR[r]! * more;
    out[width + x] = LINEAR[g]! * more;
    out[width * 2 + x] = LINEAR[b]! * more;
    out[width * 3 + x] = 1;
  }
}

/** Half the photo's size: each pixel the mean of four, counting only what is the background's own. */
function firstLevel(photo: BlurPhoto, counts: Uint8Array, glints: Coarse): Level {
  const width = Math.ceil(photo.width / 2), height = Math.ceil(photo.height / 2), data = new Float32Array(width * height * 4), row = new Float32Array(photo.width * 4);
  for (let y = 0; y < height; y += 1) for (let line = 0; line < 2; line += 1) {
    photoRow({ photo, counts, glints }, Math.min(photo.height - 1, y * 2 + line), row);
    for (let x = 0; x < width; x += 1) {
      const to = (y * width + x) * 4, left = x * 2, right = Math.min(photo.width - 1, left + 1);
      for (let channel = 0; channel < 4; channel += 1) data[to + channel]! += (row[channel * photo.width + left]! + row[channel * photo.width + right]!) / 4;
    }
  }
  return { width, height, data };
}

function halved(from: Level): Level {
  const width = Math.ceil(from.width / 2), height = Math.ceil(from.height / 2), data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const upper = y * 2 * from.width, lower = Math.min(from.height - 1, y * 2 + 1) * from.width;
    for (let x = 0; x < width; x += 1) {
      const to = (y * width + x) * 4, left = x * 2, right = Math.min(from.width - 1, left + 1);
      for (let channel = 0; channel < 4; channel += 1) {
        data[to + channel] = (from.data[(upper + left) * 4 + channel]! + from.data[(upper + right) * 4 + channel]! + from.data[(lower + left) * 4 + channel]! + from.data[(lower + right) * 4 + channel]!) / 4;
      }
    }
  }
  return { width, height, data };
}

/** Under the thing nothing is known: the background around it goes on there, ever smoother. Afterwards each pixel holds its plain color. */
function fillUnderThing(levels: readonly Level[]): void {
  for (let n = levels.length - 1; n >= 0; n -= 1) {
    const { data, height, width } = levels[n]!, coarse = levels[n + 1];
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4, own = data[at + 3]!;
      if (own >= 1) continue;
      const told = coarse ? Math.min(1, own / ENOUGH) : 1;
      for (let channel = 0; channel < 3; channel += 1) {
        data[at + channel] = (own ? told * data[at + channel]! / own : 0) + (coarse && told < 1 ? (1 - told) * between(coarse, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5, channel) : 0);
      }
    }
  }
}

function between({ data, height, width }: Level, x: number, y: number, channel: number): number {
  const left = Math.min(width - 1, Math.max(0, Math.floor(x))), top = Math.min(height - 1, Math.max(0, Math.floor(y)));
  const right = Math.min(width - 1, left + 1), low = Math.min(height - 1, top + 1);
  const u = Math.min(1, Math.max(0, x - left)), v = Math.min(1, Math.max(0, y - top));
  const upper = data[(top * width + left) * 4 + channel]! * (1 - u) + data[(top * width + right) * 4 + channel]! * u;
  const lower = data[(low * width + left) * 4 + channel]! * (1 - u) + data[(low * width + right) * 4 + channel]! * u;
  return upper * (1 - v) + lower * v;
}

/** Radii are told apart in eighths of a pixel, so that neighbors under the same disc share its work. */
const STEPS = 8;
const discs = new Map<number, Float64Array>();

/** Half the width of a disc in each of its rows, from the middle outward. */
function discRows(steps: number): Float64Array {
  const known = discs.get(steps);
  if (known) return known;
  const radius = steps / STEPS, below = (t: number): number => {
    const s = Math.min(radius, Math.max(-radius, t));
    return (s * Math.sqrt(radius * radius - s * s) + radius * radius * Math.asin(s / radius)) / 2;
  };
  const rows = Float64Array.from({ length: Math.floor(radius + 0.5) + 1 }, (_, row) => below(row + 0.5) - below(row - 0.5));
  discs.set(steps, rows);
  return rows;
}

/** The rows of one size, each pixel under its own disc, asked for from the top down. Colors one channel after the other. */
interface SoftRows { readonly width: number; at(y: number): Float32Array }

/**
 * A disc is a stack of short lines, and the sum over a line is the difference between two running sums: the work grows
 * with a disc's height, not with its area.
 */
function softRows(source: BlurSource, depth: Depth, widestRadius: number, size: number): SoftRows {
  const level = size === 0 ? null : source.levels[size - 1]!;
  const { height, width } = level ?? source.photo, scale = 2 ** size;
  const most = Math.min(DRAWN_AT * 2 + 1, Math.ceil(widestRadius / scale)) + 1, pad = most + 1, span = width + pad * 2 + 1;
  const held = most * 2 + 1, sums = Array.from({ length: held }, () => new Float64Array(span * 4)), holds = new Int32Array(held).fill(-1);
  const row = new Float32Array(width * 4), soft = new Float32Array(width), total = new Float64Array(width * 4);
  const running = (y: number): Float64Array => {
    const slot = y % held, sum = sums[slot]!;
    if (holds[slot] === y) return sum;
    holds[slot] = y;
    if (level) {
      for (let x = 0; x < width; x += 1) {
        const at = (y * width + x) * 4, counts = Math.max(GUESSED, level.data[at + 3]!);
        for (let channel = 0; channel < 3; channel += 1) row[channel * width + x] = level.data[at + channel]! * counts;
        row[width * 3 + x] = counts;
      }
    } else {
      photoRow(source, y, row);
      const half = source.levels[0]!;
      for (let x = 0; x < width; x += 1) if (row[width * 3 + x] === 0) {
        for (let channel = 0; channel < 3; channel += 1) row[channel * width + x] = between(half, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5, channel) * GUESSED;
        row[width * 3 + x] = GUESSED;
      }
    }
    for (let channel = 0; channel < 4; channel += 1) {
      const from = channel * width, to = channel * span;
      let all = 0;
      for (let x = -pad; x <= width + pad; x += 1) {
        sum[to + x + pad] = all;
        all += row[from + Math.min(width - 1, Math.max(0, x))]!;
      }
    }
    return sum;
  };
  const made = [new Float32Array(width * 3), new Float32Array(width * 3)], isRow = [-1, -1];
  return {
    width,
    at: (wanted) => {
      const y = Math.min(height - 1, Math.max(0, wanted)), slot = y & 1, out = made[slot]!;
      if (isRow[slot] === y) return out;
      isRow[slot] = y;
      total.fill(0);
      softnessOfRow(depth, (y + 0.5) / height, soft);
      for (let from = 0; from < width;) {
        const steps = Math.round(soft[from]! * widestRadius / scale * STEPS);
        let to = from + 1;
        while (to < width && Math.round(soft[to]! * widestRadius / scale * STEPS) === steps) to += 1;
        // Another size draws these.
        const radius = steps / STEPS;
        if (radius <= DRAWN_AT * 2 + 1 && (size === 0 || radius >= DRAWN_AT / 2 - 1)) {
          const lines = discRows(Math.max(steps, STEPS / 2));
          for (let line = 1 - lines.length; line < lines.length; line += 1) {
            const sum = running(Math.min(height - 1, Math.max(0, y + line))), end = 0.5 + lines[Math.abs(line)]!, whole = Math.floor(end), part = end - whole, rest = 1 - part;
            for (let channel = 0; channel < 4; channel += 1) {
              const to4 = channel * width, a = channel * span + pad + whole, b = channel * span + pad - whole + 1;
              for (let x = from; x < to; x += 1) total[to4 + x]! += rest * (sum[a + x]! - sum[b + x]!) + part * (sum[a + 1 + x]! - sum[b - 1 + x]!);
            }
          }
          for (let x = from; x < to; x += 1) for (let channel = 0; channel < 3; channel += 1) out[channel * width + x] = total[channel * width + x]! / total[width * 3 + x]!;
        }
        from = to;
      }
      return out;
    },
  };
}

/** One row of something coarse at the photo's own width. `y` is a share of the height. */
function coarseRow({ data, height, width }: Coarse, y: number, out: Float32Array): void {
  const v = Math.min(height - 1, Math.max(0, y * height - 0.5)), top = Math.floor(v), low = Math.min(height - 1, top + 1), part = v - top;
  for (let x = 0; x < out.length; x += 1) {
    const u = Math.min(width - 1, Math.max(0, (x + 0.5) / out.length * width - 0.5)), left = Math.floor(u), right = Math.min(width - 1, left + 1), along = u - left;
    out[x] = (data[top * width + left]! * (1 - along) + data[top * width + right]! * along) * (1 - part) + (data[low * width + left]! * (1 - along) + data[low * width + right]! * along) * part;
  }
}

/** Even noise with a spread of one, the same every time. */
const NOISE = (() => {
  let seed = 1;
  const next = (): number => {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
    return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
  };
  return Float32Array.from({ length: 1 << 16 }, () => next() + next() + next() + next() - 2).map((value) => value * Math.sqrt(3));
})();

/**
 * The soft background as a layer over the photo: straight sRGB RGBA, clear where the photo shows as it is. `rowsDone` is
 * awaited every so many rows; when it says no, the work ends and nothing comes back.
 */
export async function softBackground(source: BlurSource, depth: Depth, amount: number, rowsDone: (share: number) => Promise<boolean>): Promise<Uint8Array | null> {
  const { photo: { height, rgba, sharp, width }, grain, levels, stays } = source, out = new Uint8Array(width * height * 4);
  const widestRadius = Math.max(width, height) * WIDEST * amount, soft = new Float32Array(width);
  const sizes = Array.from({ length: Math.min(levels.length, Math.max(0, Math.ceil(Math.log2(widestRadius / DRAWN_AT)))) + 1 }, (_, size) => softRows(source, depth, widestRadius, size));
  const across = sizes.map((size) => new Float32Array(size.width * 3)), isRow = new Int32Array(sizes.length);
  /** One size's colors at this height, still at its own width. */
  const rowOf = (size: number, y: number): Float32Array => {
    if (size === 0) return sizes[0]!.at(y);
    const mixed = across[size]!;
    if (isRow[size] === y + 1) return mixed;
    isRow[size] = y + 1;
    const from = (y + 0.5) / 2 ** size - 0.5, top = Math.floor(from), part = from - top, upper = sizes[size]!.at(top), lower = sizes[size]!.at(top + 1);
    for (let at = 0; at < mixed.length; at += 1) mixed[at] = upper[at]! * (1 - part) + lower[at]! * part;
    return mixed;
  };
  const color = new Float32Array(width * 3), leaves = new Float32Array(width), before = new Float32Array(3);
  for (let y = 0; y < height; y += 1) {
    if (y % 64 === 0 && !await rowsDone(y / height)) return null;
    softnessOfRow(depth, (y + 0.5) / height, soft);
    coarseRow(stays, (y + 0.5) / height, leaves);
    const noise = Math.imul(y, 40503) & 65535;
    for (let from = 0; from < width;) {
      const steps = Math.round(soft[from]! * widestRadius * STEPS);
      let to = from + 1;
      while (to < width && Math.round(soft[to]! * widestRadius * STEPS) === steps) to += 1;
      const radius = steps / STEPS;
      // Under a disc smaller than a pixel the photo stays as it is.
      if (radius > 0.5) {
        const size = Math.min(sizes.length - 1, Math.max(0, Math.log2(radius / DRAWN_AT))), lower = Math.floor(size), part = size - lower;
        for (const [n, share] of part > 0 ? [[lower, 1 - part], [lower + 1, part]] as const : [[lower, 1]] as const) {
          const colors = rowOf(n, y), wide = sizes[n]!.width, scale = 2 ** n, first = n === lower;
          for (let x = from; x < to; x += 1) {
            const at = Math.max(0, (x + 0.5) / scale - 0.5), left = Math.min(wide - 1, Math.floor(at)), right = Math.min(wide - 1, left + 1), u = at - left;
            for (let channel = 0; channel < 3; channel += 1) {
              const value = share * (colors[channel * wide + left]! * (1 - u) + colors[channel * wide + right]! * u), slot = channel * width + x;
              color[slot] = first ? value : color[slot]! + value;
            }
          }
        }
        const rough = Math.max(0.3, grain * Math.min(1, radius / 3));
        for (let x = from; x < to; x += 1) {
          const at = y * width + x;
          let behind = 1 - sharp[at]! / 255;
          if (behind === 0 || rgba[at * 4 + 3]! < 255) continue;
          const mixed = behind < 1;
          if (mixed) for (let channel = 0; channel < 3; channel += 1) {
            before[channel] = between(levels[0]!, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5, channel);
            // A pixel cannot hold more of the old background's light than it has.
            if (before[channel]! > 0) behind = Math.min(behind, LINEAR[rgba[at * 4 + channel]!]! / before[channel]!);
          }
          const speck = NOISE[(noise + x) & 65535]! * rough * behind;
          for (let channel = 0; channel < 3; channel += 1) {
            // What is left of it once the old background is taken out is the thing's own light.
            const own = mixed ? Math.max(0, LINEAR[rgba[at * 4 + channel]!]! - behind * before[channel]!) : 0;
            const light = Math.min(1, own + color[channel * width + x]! * behind);
            out[at * 4 + channel] = Math.min(255, Math.max(0, Math.round(CODES[Math.round(light * 65536)]! + speck)));
          }
          out[at * 4 + 3] = Math.round(255 * (1 - leaves[x]!));
        }
      }
      from = to;
    }
  }
  return out;
}
