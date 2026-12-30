/** Takes out of a cut what is left of the old ground: the haze beside a hard rim, and the small gaps in which a colored ground shows. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { outlineAtFullSize } from '@/lib/marketplace/outlineAtFullSize';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { grown } from './grown';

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
/** From this share of the plainest color near it on a pixel is all thing. */
const MOSTLY = 0.8;

/**
 * `outlineAtFullSize` leaves a white ground to finders by color, and there is none here: one shade darker it draws its line there as well.
 * Only beside ground that the finder saw clearly: a gloss or white print inside of the thing is as pale, and a line round it would make it a hole.
 */
export function lineOnWhite(photo: Pixels, cover: Uint8Array, grid: number): Uint8Array | null {
  const { height, width } = photo, line = outlineAtFullSize({ width, height, rgba: photo.data.map((value, at) => (at % 4 === 3 ? value : Math.max(0, value - 14))) }, cover, grid);
  if (!line) return null;
  const { components, labels } = labelComponents(cover.map((value) => Number(value < 128)), width, height, 4), covered = new Float64Array(components.length + 1);
  labels.forEach((id, p) => { covered[id]! += cover[p]!; });
  const clear = new Set(components.filter(({ id, pixels, touchesFrame }) => touchesFrame || covered[id]! < pixels * SEEN_CLEAR).map(({ id }) => id)), beside = grown(Uint8Array.from(labels, (id) => Number(clear.has(id))), width, height, Math.ceil(REACH * Math.max(1, Math.max(width, height) / grid)));
  return line.map((value, p) => (beside[p] ? value : cover[p]!));
}

/** Without the haze beside its rim, and open where a gap shows the ground. */
export const cleaned = (photo: Pixels, cover: Uint8Array, grid: number): Uint8Array => withoutGround(photo, withoutHaze(cover, photo.width, photo.height, grid), grid);

function withoutHaze(cover: Uint8Array, width: number, height: number, grid: number): Uint8Array {
  const far = Math.max(FADES_LEAST, Math.round(FADES * Math.max(width, height) / grid)), body = cover.map((value) => Number(value >= 128)), near = grown(body, width, height, far), wide = grown(near, width, height, far);
  const { components, labels } = labelComponents(body.map((value) => 1 - value), width, height, 4), outside = new Set(components.filter(({ touchesFrame }) => touchesFrame).map(({ id }) => id)), isHaze = (p: number): boolean => !near[p] && outside.has(labels[p]!);
  let haze = 0, line = 0;
  for (let p = 0; p < cover.length; p += 1) { if (cover[p]! > CLEAR && isHaze(p)) haze += 1; if (body[p] && (!body[p - 1] || !body[p + 1] || !body[p - width] || !body[p + width])) line += 1; }
  if (!haze || haze > line * SOFT) return cover;
  const left = cover.map((value, p) => (!isHaze(p) ? value : wide[p] ? value >> 1 : 0)), rest = labelComponents(left.map((value) => Number(value > CLEAR)), width, height, 8), most = new Uint8Array(rest.components.length + 1);
  // A thin line of it can stay where the drawn edge ended, with clear ground between it and the thing.
  rest.labels.forEach((id, p) => { most[id] = Math.max(most[id]!, left[p]!); });
  return left.map((value, p) => (most[rest.labels[p]!]! < ALONE ? 0 : value));
}

function withoutGround({ data, height, width }: Pixels, cover: Uint8Array, grid: number): Uint8Array {
  const step = Math.max(1, Math.max(width, height) / grid), body = cover.map((value) => Number(value >= 128)), beside = grown(body, width, height, Math.round(BESIDE * step)), touches = grown(cover.map((value) => Number(value > CLEAR)), width, height, Math.round(3 * step));
  const by = [0, 1, 2].map(() => new Uint32Array(256)), off = (p: number, ground: readonly number[]): number => Math.max(...ground.map((value, c) => Math.abs(data[p * 4 + c]! - value)));
  let around = 0, all = 0;
  for (let p = 0; p < cover.length; p += 1) { all += body[p]!; if (beside[p] && !touches[p]) { around += 1; by.forEach((one, c) => { one[data[p * 4 + c]!]! += 1; }); } }
  const ground = by.map((one) => { let sum = 0; return one.findIndex((many) => (sum += many) >= around / 2); });
  const isColored = Math.max(...ground) - Math.min(...ground) >= COLORED;
  if (!around || (!isColored && Math.max(...ground) > DARK)) return cover;
  let same = 0;
  for (let p = 0; p < cover.length; p += 1) if (beside[p] && !touches[p] && off(p, ground) <= LIKE * 2) same += 1;
  const like = cover.map((value, p) => Number(value > CLEAR && off(p, ground) <= LIKE)), { components, labels } = labelComponents(like, width, height, 4), covered = new Float64Array(components.length + 1), isOpen = new Uint8Array(components.length + 1);
  labels.forEach((id, p) => { covered[id]! += cover[p]!; if (id && [p - 1, p + 1, p - width, p + width].some((beside) => (cover[beside] ?? 0) <= CLEAR)) isOpen[id] = 1; });
  const mine = components.filter(({ id, pixels }) => pixels >= Math.max(6, all * GAP) && (isColored || (!isOpen[id] && covered[id]! < pixels * UNSURE)));
  if (same < around * PLAIN || !mine.length || mine.reduce((sum, { pixels }) => sum + pixels, 0) > all * OWN) return cover;
  const ids = new Set(mine.map(({ id }) => id)), seed = Uint8Array.from(labels, (id) => Number(ids.has(id))), reach = Math.ceil(RIM * step), rim = grown(seed, width, height, reach * 2), out = cover.slice();
  for (let p = 0; p < cover.length; p += 1) {
    if (!rim[p]) continue;
    if (seed[p]) { out[p] = 0; continue; }
    // Between the ground's color and the plainest one near it: that much of the thing is there.
    const x = p % width, y = (p - x) / width;
    let most = 0;
    for (let v = Math.max(0, y - reach); v <= Math.min(height - 1, y + reach); v += 1) for (let u = Math.max(0, x - reach); u <= Math.min(width - 1, x + reach); u += 1) most = Math.max(most, off(v * width + u, ground));
    if (most > LIKE * 3) out[p] = Math.min(cover[p]!, Math.round(255 * Math.min(1, Math.max(0, off(p, ground) - LIKE) / (most * MOSTLY - LIKE))));
  }
  return out;
}
