/** Takes out of a cut what is left of the old ground: the haze beside a hard rim, and the small gaps in which a colored ground shows. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { outlineAtFullSize } from '@/lib/marketplace/outlineAtFullSize';

import { both, chosenOf, eachRun, filledIn, grownRuns, less, outsideOf, partsOf, pixelsIn, runsAt, runsOf, thoseOf, type Runs } from './runs';

/** Of 255: what is covered less is nothing to the eye. */
const CLEAR = 6;
/** Below this mean, of 255, the finder saw an opening clearly; and so far from clear ground the line on white may lie, in steps of the grid. */
const SEEN_CLEAR = 24, REACH = 4;
/** So many steps of the finder's grid beyond the line, and pixels at least, a hard rim may fade; twice as far out nothing is left of it. */
const FADES = 1.5, FADES_LEAST = 2;
/** With more haze than this for each pixel of its line a thing is soft by nature: fur, a fringe, a veil. */
const SOFT = 2.5;
/** Haze that touches nothing covered at least this much, of 255, belongs to no thing. */
const ALONE = 96;
/** A ground has a color when its channels lie this far apart; so near to it a pixel is ground, in levels. */
const COLORED = 24, LIKE = 14;
/** A dark ground has none, and a dark thing may be as dark: there only a place goes that is closed in all round, and that the finder itself was unsure of. Darker than this in all channels, and covered less than this. */
const DARK = 50, UNSURE = 200;
/** The share of the ground beside the thing that must be of that one color; the share of the thing that may be of it, past which it is the thing's own; and the least size of a gap, as a share of the thing. */
const PLAIN = 0.8, OWN = 0.02, GAP = 0.00004;
/** How far round the thing the ground is read, and round a gap its rim goes, in steps of the grid. */
const BESIDE = 24, RIM = 2;
/**
 * What the finder saw as solid is a gap only where it has the ground's hue, so many levels off at most in the mean of each channel with its light taken out, and where along so much of its rim another color begins within that reach.
 * A foot or a fleck that comes near the ground's color lacks the one or the other.
 */
const SAME_HUE = 4.2, EDGED = 0.75;
/** From this share of the plainest color near it on a pixel is all thing. */
const MOSTLY = 0.8;

/** From this cover on, of 255, a place that has nothing less covered so many steps of the grid around it, and pixels at least, is all thing where its color is so many levels off the ground's: the finder was only not quite sure of it. */
const NEARLY = 200, DEEP = 1.5, DEEP_LEAST = 3, OTHER = 60;

/** So many levels darker a white ground is one that the line can be drawn beside. */
const DARKER = 14;

/**
 * `outlineAtFullSize` leaves a white ground to finders by color, and there is none here: one shade darker it draws its line there as well.
 * Only beside ground that the finder saw clearly: a gloss or white print inside of the thing is as pale, and a line round it would make it a hole.
 */
export function lineOnWhite(photo: Pixels, cover: Uint8Array, grid: number): Uint8Array | null {
  const { height, width } = photo, line = outlineAtFullSize({ width, height, rgba: photo.data }, cover, grid, DARKER);
  if (!line) return null;
  const under = runsOf(cover, width, height, 128, true), parts = partsOf(under, 0), covered = sumsOf(cover, under, parts), out = cover.slice();
  eachRun(grownRuns(chosenOf(under, parts, ({ id, pixels, touchesFrame }) => touchesFrame || covered[id]! < pixels * SEEN_CLEAR), Math.ceil(REACH * Math.max(1, Math.max(width, height) / grid))), (from, end) => { out.set(line.subarray(from, end), from); });
  return out;
}
/** What is covered of each part, all together. */
function sumsOf(cover: Uint8Array, one: Runs, { ids, parts }: ReturnType<typeof partsOf>): Float64Array {
  const sums = new Float64Array(parts.length + 1);
  eachRun(one, (from, end, run) => { let sum = 0; for (let p = from; p < end; p += 1) sum += cover[p]!; sums[ids[run]!]! += sum; });
  return sums;
}

/** Without the haze beside its rim, and open where a gap shows the ground. */
export function cleaned(photo: Pixels, cover: Uint8Array, grid: number): Uint8Array {
  const { height, width } = photo, readOf = (one: Uint8Array): Read => runsAt(one, width, height, 128, CLEAR + 1) as [Runs, Runs], read = readOf(cover), clear = withoutHaze(cover, width, height, grid, read);
  return withoutGround(photo, clear, grid, clear === cover ? read : readOf(clear));
}

/** The runs of what is covered by half and of what is covered at all. */
type Read = readonly [body: Runs, covers: Runs];
function withoutHaze(cover: Uint8Array, width: number, height: number, grid: number, read: Read): Uint8Array {
  const far = Math.max(FADES_LEAST, Math.round(FADES * Math.max(width, height) / grid)), [body, covers] = read, near = grownRuns(body, far), under = outsideOf(body), hazy = less(chosenOf(under, partsOf(under, 0), ({ touchesFrame }) => touchesFrame), near);
  const haze = pixelsIn(both(covers, hazy));
  if (!haze || haze > lineOf(body) * SOFT) return cover;
  const left = cover.slice(), clear = less(hazy, grownRuns(near, far));
  eachRun(less(hazy, clear), (from, end) => { for (let p = from; p < end; p += 1) left[p] = left[p]! >> 1; });
  filledIn(left, clear, 0);
  // A thin line of it can stay where the drawn edge ended, with clear ground between it and the thing.
  const rest = runsOf(left, width, height, CLEAR + 1), parts = partsOf(rest, 1), isKept = new Uint8Array(parts.parts.length + 1), out = new Uint8Array(cover.length);
  eachRun(rest, (from, end, run) => { const id = parts.ids[run]!; for (let p = from; p < end && !isKept[id]; p += 1) if (left[p]! >= ALONE) isKept[id] = 1; });
  eachRun(rest, (from, end, run) => { if (isKept[parts.ids[run]!]) out.set(left.subarray(from, end), from); });
  return out;
}
/** So many of its pixels lie at its rim. A row goes on in the next one, as the bytes do. */
function lineOf(body: Runs): number {
  const { at, first, height, last, width } = body, ends = (y: number): boolean => y >= 0 && last[y]! > first[y]! && at[last[y]! * 2 - 1] === width, begins = (y: number): boolean => y < height && last[y]! > first[y]! && at[first[y]! * 2] === 0;
  let inside = 0;
  for (let y = 1; y < height - 1; y += 1) {
    let i = first[y - 1]!, j = first[y + 1]!;
    for (let n = first[y]!; n < last[y]!; n += 1) {
      const from = at[n * 2]!, end = at[n * 2 + 1]!, l = from === 0 && ends(y - 1) ? 0 : from + 1, r = end === width && begins(y + 1) ? width : end - 1;
      while (i < last[y - 1]! && at[i * 2 + 1]! <= l) i += 1;
      while (j < last[y + 1]! && at[j * 2 + 1]! <= l) j += 1;
      for (let a = i, b = j; a < last[y - 1]! && b < last[y + 1]!;) {
        inside += Math.max(0, Math.min(r, at[a * 2 + 1]!, at[b * 2 + 1]!) - Math.max(l, at[a * 2]!, at[b * 2]!));
        if (at[a * 2 + 1]! < at[b * 2 + 1]!) a += 1; else b += 1;
      }
    }
  }
  return pixelsIn(body) - inside;
}

/** Solid where only the finder's doubt makes it pale. The colors of a rim are cleaned as far in as it is pale, and a bare arm took the print of the sleeve above it. */
export function firmed({ data, height, width }: Pixels, cover: Uint8Array, grid: number): Uint8Array {
  const step = Math.max(1, Math.max(width, height) / grid), [covers, nearly, solid] = runsAt(cover, width, height, CLEAR + 1, NEARLY, 255) as [Runs, Runs, Runs], pale = less(less(nearly, grownRuns(outsideOf(nearly), Math.max(DEEP_LEAST, Math.round(DEEP * step)))), solid);
  if (!pixelsIn(pale)) return cover;
  const ring = less(grownRuns(covers, Math.round(BESIDE * step)), grownRuns(covers, Math.round(3 * step))), around = pixelsIn(ring), ground = [0, 1, 2].map((c) => { const many = new Uint32Array(256); eachRun(ring, (from, end) => { for (let at = from * 4 + c; at < end * 4; at += 4) many[data[at]!]! += 1; }); let sum = 0; return many.findIndex((one) => (sum += one) >= around / 2); });
  return around ? filledIn(cover.slice(), thoseOf(pale, (p) => ground.some((value, c) => Math.abs(data[p * 4 + c]! - value) >= OTHER)), 255) : cover;
}

function withoutGround({ data, height, width }: Pixels, cover: Uint8Array, grid: number, [body, covers]: Read): Uint8Array {
  const step = Math.max(1, Math.max(width, height) / grid), ring = less(grownRuns(body, Math.round(BESIDE * step)), grownRuns(covers, Math.round(3 * step)));
  const reds = new Uint32Array(256), greens = new Uint32Array(256), blues = new Uint32Array(256), around = pixelsIn(ring), all = pixelsIn(body);
  eachRun(ring, (from, end) => { for (let at = from * 4; at < end * 4; at += 4) { reds[data[at]!]! += 1; greens[data[at + 1]!]! += 1; blues[data[at + 2]!]! += 1; } });
  const [red, green, blue] = [reds, greens, blues].map((one) => { let sum = 0; return one.findIndex((many) => (sum += many) >= around / 2); }) as [number, number, number], isColored = Math.max(red, green, blue) - Math.min(red, green, blue) >= COLORED;
  if (!around || (!isColored && Math.max(red, green, blue) > DARK)) return cover;
  const off = (p: number): number => { const r = Math.abs(data[p * 4]! - red), g = Math.abs(data[p * 4 + 1]! - green), b = Math.abs(data[p * 4 + 2]! - blue), most = r > g ? r : g; return most > b ? most : b; };
  let same = 0;
  eachRun(ring, (from, end) => { for (let p = from; p < end; p += 1) if (off(p) <= LIKE * 2) same += 1; });
  if (same < around * PLAIN) return cover;
  const like = thoseOf(covers, (p) => off(p) <= LIKE), parts = partsOf(like, 0), least = Math.max(6, all * GAP), isOpen = new Uint8Array(parts.parts.length + 1), covered = sumsOf(cover, like, parts), isSolid = (id: number, pixels: number): boolean => covered[id]! >= pixels * UNSURE;
  if (!isColored) eachRun(like, (from, end, run) => { const id = parts.ids[run]!; for (let p = from; p < end && !isOpen[id]; p += 1) if ((cover[p - 1] ?? 0) <= CLEAR || (cover[p + 1] ?? 0) <= CLEAR || (cover[p - width] ?? 0) <= CLEAR || (cover[p + width] ?? 0) <= CLEAR) isOpen[id] = 1; });
  const alike = chosenOf(like, parts, ({ id, pixels }) => pixels >= least && (isColored || (!isOpen[id] && !isSolid(id, pixels)))), many = pixelsIn(alike);
  if (!many || many > all * OWN) return cover;
  const reach = Math.ceil(RIM * step), colors = new Float64Array((parts.parts.length + 1) * 3), edges = new Float64Array(parts.parts.length + 1), light = red * red + green * green + blue * blue;
  if (isColored) eachRun(like, (from, end, run) => {
    const id = parts.ids[run]!, { pixels } = parts.parts[id - 1]!, row = from - from % width, y = row / width;
    if (pixels < least || !isSolid(id, pixels)) return;
    for (let p = from; p < end; p += 1) {
      for (let c = 0; c < 3; c += 1) colors[id * 3 + c]! += data[p * 4 + c]!;
      for (const [by, most] of [[-1, p - row], [1, row + width - 1 - p], [-width, y], [width, height - 1 - y]] as const) {
        if (!most || cover[p + by]! <= CLEAR || off(p + by) <= LIKE) continue;
        let k = 1;
        while (k <= reach && k <= most && off(p + by * k) <= LIKE * 2) k += 1;
        edges[id]! += Number(k <= reach && k <= most) - EDGED;
      }
    }
  });
  const isGap = (id: number, pixels: number): boolean => { const [r, g, b] = [0, 1, 2].map((c) => colors[id * 3 + c]! / pixels) as [number, number, number], level = (r * red + g * green + b * blue) / light; return edges[id]! >= 0 && Math.max(Math.abs(r - red * level), Math.abs(g - green * level), Math.abs(b - blue * level)) <= SAME_HUE; };
  const seed = isColored ? chosenOf(like, parts, ({ id, pixels }) => pixels >= least && (!isSolid(id, pixels) || isGap(id, pixels))) : alike;
  if (!pixelsIn(seed)) return cover;
  // How far from the ground the plainest color near each pixel lies: the most along the rows first, then the most of those down the columns.
  const rim = grownRuns(seed, reach * 2), out = cover.slice(), far = new Uint8Array(cover.length), across = new Uint8Array(cover.length), beside = grownRuns(rim, reach);
  eachRun(beside, (from, end) => { for (let p = from; p < end; p += 1) far[p] = off(p); });
  eachRun(beside, (from, end) => { const row = from - from % width; for (let p = from; p < end; p += 1) { let most = 0; for (let q = Math.max(row, p - reach), stop = Math.min(row + width - 1, p + reach); q <= stop; q += 1) if (far[q]! > most) most = far[q]!; across[p] = most; } });
  eachRun(less(rim, seed), (from, end) => {
    for (let p = from; p < end; p += 1) {
      // Between the ground's color and the plainest one near it: that much of the thing is there.
      let most = 0;
      for (let q = p - Math.min(reach, Math.floor(p / width)) * width, stop = Math.min(cover.length - 1, p + reach * width); q <= stop; q += width) if (across[q]! > most) most = across[q]!;
      if (most > LIKE * 3) out[p] = Math.min(cover[p]!, Math.round(255 * Math.min(1, Math.max(0, far[p]! - LIKE) / (most * MOSTLY - LIKE))));
    }
  });
  return filledIn(out, seed, 0);
}
