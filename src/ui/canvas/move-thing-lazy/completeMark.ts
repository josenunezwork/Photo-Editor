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
  const bin = new Uint16Array(n), first = new Uint8Array(n);
  const cr = new Float32Array(n), cg = new Float32Array(n), cb = new Float32Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = left + Math.floor(x * f), x1 = Math.max(x0 + 1, left + Math.floor((x + 1) * f)), y0 = top + Math.floor(y * f), y1 = Math.max(y0 + 1, top + Math.floor((y + 1) * f));
    let r = 0, g = 0, b = 0, on = 0, count = 0;
    for (let yy = y0; yy < y1; yy += 1) for (let i = yy * width + x0; i < yy * width + x1; i += 1) { r += data[i * 4]!; g += data[i * 4 + 1]!; b += data[i * 4 + 2]!; on += Number(mark[i]! >= 0.5); count += 1; }
    const step = (sum: number) => Math.min(BINS - 1, Math.floor(sum / count / (256 / BINS)));
    const idx = y * w + x;
    cr[idx] = r / count; cg[idx] = g / count; cb[idx] = b / count;
    bin[idx] = step(r) * BINS * BINS + step(g) * BINS + step(b);
    first[idx] = Number(on * 2 >= count);
  }
  const far = (size / f) * FAR, soft = blurred(blurred(Float32Array.from(first), w, h, Math.ceil(far / 2)), w, h, Math.ceil(far / 2));
  // Suppress soft-gradient cast shadows on the ground without suppressing crisp dark object borders (e.g. a sign frame).
  const gR = Math.max(8, Math.round(far * 1.1)), bgMask = Float32Array.from(first, (on, i) => Number(!on && soft[i]! < 0.25));
  const bgWt = blurred(bgMask, w, h, gR);
  const bgR = blurred(cr.map((v, i) => v * bgMask[i]!), w, h, gR);
  const bgG = blurred(cg.map((v, i) => v * bgMask[i]!), w, h, gR);
  const bgB = blurred(cb.map((v, i) => v * bgMask[i]!), w, h, gR);
  const softShade = new Uint8Array(n);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x;
    if (first[i] || bgWt[i]! < 0.03) continue;
    const gr = bgR[i]! / bgWt[i]!, gg = bgG[i]! / bgWt[i]!, gb = bgB[i]! / bgWt[i]!;
    const r = cr[i]!, g = cg[i]!, b = cb[i]!, s = (r * gr + g * gg + b * gb) / Math.max(1, gr * gr + gg * gg + gb * gb);
    if (s < 0.45 || s > 0.98 || Math.max(Math.abs(r - gr * s), Math.abs(g - gg * s), Math.abs(b - gb * s)) > 14) continue;
    // Measure only the outward step (away from `first`, toward lower `soft`) so a shadow beside a dark border is not fooled by the border, while a crisp dark border itself jumps sharply onto the wall.
    let outStep = 0;
    for (const j of [i - 1, i + 1, i - w, i + w]) if (!first[j] && soft[j]! <= soft[i]!) {
      outStep = Math.max(outStep, Math.abs(r - cr[j]!), Math.abs(g - cg[j]!), Math.abs(b - cb[j]!));
    }
    if (outStep <= 20) softShade[i] = 1;
  }
  let now = first;
  for (let round = 0; round < ROUNDS; round += 1) {
    const last = now, thing = colorsOf(bin, (i) => last[i] === 1), ground = colorsOf(bin, (i) => last[i] === 0);
    const says = new Float32Array(n);
    for (let i = 0; i < n; i += 1) says[i] = softShade[i] ? -4 : Math.max(-4, Math.min(4, Math.log((thing[bin[i]!]! + 1e-5) / (ground[bin[i]!]! + 1e-5))));
    const agreed = blurred(says, w, h, AGREE), next = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) next[i] = Number(first[i] === 1 || (!softShade[i] && soft[i]! > 0.02 && agreed[i]! + HELD * (soft[i]! * 2 - 1) > 0));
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
        // Never paint back over an opening or background pocket that `settleMark` marked as OPEN_GROUND (< 0).
        if (out[yy * width + xx]! >= 0) out[yy * width + xx] = 1;
      }
    }
  }
  return out;
}
