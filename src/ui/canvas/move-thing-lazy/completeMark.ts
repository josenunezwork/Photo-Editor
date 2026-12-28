import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { PhotoPixels } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

/**
 * A mark made without the object finder follows the photo's colors only so far, and leaves out an ear or a paw, which then
 * stays behind. Here the thing's colors are weighed against those of the ground round it, and what is more like the thing
 * and hangs together with it is added. Nothing is taken away: a shoe's dark sole is no less a part of it than the box below.
 */

/** Long side of the picture this is done in, and the room round the mark that is looked at, as a share of its longer side. */
const EDGE = 360, ROOM = 0.45;
/** Color steps in each channel. */
const BINS = 16;
/** Rounds: the colors are counted again with each better outline. */
const ROUNDS = 5;
/** How far from the outline, as a share of the thing's longer side, a piece may lie; how much lying far off counts against it; and over how many pixels neighbours agree. */
const FAR = 0.3, HELD = 1.2, AGREE = 2;
/** More than this many times the first mark is no longer the same thing: the ground has its colors. */
const MOST = 2;

function blurred(plane: Float32Array, w: number, h: number, r: number): Float32Array {
  let from = plane;
  for (const [step, length, lines, next] of [[1, w, h, w], [w, h, w, 1]] as const) {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) for (let k = 0; k < length; k += 1) {
      let sum = 0, n = 0;
      for (let i = Math.max(0, k - r); i <= Math.min(length - 1, k + r); i += 1) { sum += from[line * next + i * step]!; n += 1; }
      to[line * next + k * step] = sum / n;
    }
    from = to;
  }
  return from;
}

/** How often each color comes, with its neighbours counted in, over all that `takes` names; adds up to 1. */
function colorsOf(bin: Uint16Array, takes: (i: number) => boolean): Float32Array {
  let counts = new Float32Array(BINS ** 3), all = 0;
  for (let i = 0; i < bin.length; i += 1) if (takes(i)) { counts[bin[i]!]! += 1; all += 1; }
  for (const step of [1, BINS, BINS * BINS]) {
    const soft = new Float32Array(counts.length);
    for (let i = 0; i < soft.length; i += 1) {
      const at = Math.floor(i / step) % BINS;
      soft[i] = counts[i]! * 0.5 + (at > 0 ? counts[i - step]! * 0.25 : 0) + (at < BINS - 1 ? counts[i + step]! * 0.25 : 0);
    }
    counts = soft;
  }
  return counts.map((count) => count / Math.max(1, all));
}

/** `mark` (0 to 1, as large as `photo`) with the pieces of the thing that it lacks. */
export function completeMark(mark: Float32Array, photo: PhotoPixels): Float32Array {
  const { data, height, width } = photo;
  let left = width, right = -1, top = height, foot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (mark[y * width + x]! >= 0.5) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  if (right < 0) return mark;
  const size = Math.max(right - left, foot - top) + 1, room = Math.ceil(size * ROOM);
  left = Math.max(0, left - room); top = Math.max(0, top - room); right = Math.min(width, right + room + 1); foot = Math.min(height, foot + room + 1);
  const f = Math.max(1, Math.max(right - left, foot - top) / EDGE), w = Math.floor((right - left) / f), h = Math.floor((foot - top) / f), n = w * h;
  const bin = new Uint16Array(n), first = new Uint8Array(n), open = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = left + Math.floor(x * f), x1 = Math.max(x0 + 1, left + Math.floor((x + 1) * f)), y0 = top + Math.floor(y * f), y1 = Math.max(y0 + 1, top + Math.floor((y + 1) * f));
    let r = 0, g = 0, b = 0, on = 0, neg = 0, count = 0;
    for (let yy = y0; yy < y1; yy += 1) for (let i = yy * width + x0; i < yy * width + x1; i += 1) {
      r += data[i * 4]!; g += data[i * 4 + 1]!; b += data[i * 4 + 2]!;
      if (mark[i]! >= 0.5) on += 1;
      else if (mark[i]! < 0) neg += 1;
      count += 1;
    }
    const step = (sum: number) => Math.min(BINS - 1, Math.floor(sum / count / (256 / BINS)));
    bin[y * w + x] = step(r) * BINS * BINS + step(g) * BINS + step(b);
    first[y * w + x] = Number(on * 2 >= count);
    open[y * w + x] = Number(neg * 2 >= count);
  }
  const far = (size / f) * FAR, soft = blurred(blurred(Float32Array.from(first), w, h, Math.ceil(far / 2)), w, h, Math.ceil(far / 2));
  let now = first;
  for (let round = 0; round < ROUNDS; round += 1) {
    const last = now, thing = colorsOf(bin, (i) => last[i] === 1), ground = colorsOf(bin, (i) => last[i] === 0);
    const says = new Float32Array(n);
    for (let i = 0; i < n; i += 1) says[i] = Math.max(-4, Math.min(4, Math.log((thing[bin[i]!]! + 1e-5) / (ground[bin[i]!]! + 1e-5))));
    const agreed = blurred(says, w, h, AGREE), next = new Uint8Array(n);
    // Never force ground-colored pixels inside an open handle hole (`< 0`) into the thing.
    for (let i = 0; i < n; i += 1) next[i] = Number(first[i] === 1 || (!open[i] && soft[i]! > 0.02 && agreed[i]! + HELD * (soft[i]! * 2 - 1) > 0));
    const { labels } = labelComponents(next, w, h, 4), joined = new Set<number>();
    for (let i = 0; i < n; i += 1) if (first[i]) joined.add(labels[i]!);
    now = next.map((on, i) => Number(on === 1 && joined.has(labels[i]!)));
  }
  const sum = (plane: Uint8Array) => plane.reduce((all, on) => all + on, 0);
  if (sum(now) > sum(first) * MOST) return mark;
  const out = mark.slice();
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (first[i] || !now[i]) continue;
    for (let yy = top + Math.floor(y * f); yy < top + Math.floor((y + 1) * f); yy += 1) {
      for (let xx = left + Math.floor(x * f); xx < left + Math.floor((x + 1) * f); xx += 1) {
        const at = yy * width + xx;
        if (out[at]! >= 0) out[at] = 1;
      }
    }
  }
  return out;
}

/** Cells to each side of the outline that are compared, the least step of light there that is an edge, how much more often the thing has a color than the ground, and most of the outline that may cut through it. */
const BESIDE = 4, NO_EDGE = 0.15, OWN = 1.5, CUT_THROUGH = 0.16;

/** Whether the outline of `on` (1 on the thing, as large as `photo`, a small copy) runs through the thing's own colors with no edge there: only a part of it was found. */
export function isTorn(on: Uint8Array, { data, height, width }: PhotoPixels): boolean {
  let left = width, right = -1, top = height, foot = -1;
  for (let i = 0; i < on.length; i += 1) if (on[i]) { const x = i % width, y = (i - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y); }
  const room = Math.round(Math.max(right - left, foot - top) * ROOM), thing = new Float32Array(BINS ** 3), ground = new Float32Array(BINS ** 3), step = 256 / BINS;
  const binOf = (r: number, g: number, b: number) => (Math.floor(r / step) * BINS + Math.floor(g / step)) * BINS + Math.floor(b / step);
  let own = 0, other = 0, all = 0, through = 0;
  for (let y = Math.max(0, top - room); y < Math.min(height, foot + room); y += 1) for (let x = Math.max(0, left - room); x < Math.min(width, right + room); x += 1) {
    const i = y * width + x, bin = binOf(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    if (on[i]) { thing[bin]! += 1; own += 1; } else { ground[bin]! += 1; other += 1; }
  }
  const mean = (at: number) => [0, 1, 2].map((c) => { let sum = 0; for (const row of [-width, 0, width]) for (const by of [-1, 0, 1]) sum += data[(at + row + by) * 4 + c]!; return sum / 9; }) as [number, number, number];
  const far = BESIDE * 2;
  for (let y = far; y < height - far; y += 1) for (let x = far; x < width - far; x += 1) if (on[y * width + x]) for (const to of [1, -1, width, -width]) {
    const i = y * width + x;
    if (on[i + to]) continue;
    const within = mean(i - to * BESIDE), beyond = mean(i + to * (BESIDE + 1)), bin = binOf(...beyond);
    all += 1;
    if (within.every((v, c) => Math.abs(v - beyond[c]!) < NO_EDGE * (Math.max(v, beyond[c]!) + 20)) && thing[bin]! * other > OWN * ground[bin]! * own) through += 1;
  }
  return through > all * CUT_THROUGH;
}
