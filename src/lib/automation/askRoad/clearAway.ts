/**
 * Takes things off a ground that is not even, with the app's own fill: each thing goes with its shadow, and what lies around
 * it goes on there (lib/fill). It draws nothing new, so a place that only a picture of something new could fill is refused.
 */
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { takeShadow } from '@/lib/fill/widerHole';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Pixels } from '@/lib/automation/askChain/types';

import { wholeMark } from './clearMark';
import type { ClearAway, Thing } from './contract';

/** The fill looks at so much around a hole, in shares of its length, and never at more pixels each way. */
const AROUND = 0.8, MOST_AROUND = 768, LEAST_AROUND = 64;
/** Past this share of the photo there is too little left to go on from. */
const MOST = 0.4;
const NO_WAY = '`imagine` is the way here.';

type Mark = Uint8Array;

/** All pixels inside of a place: a box, or an outline as x, y, x, y. */
function markPlace(mark: Mark, { height, width }: Pixels, place: readonly number[]): void {
  const points = place.length === 4 ? [place[0]!, place[1]!, place[2]!, place[1]!, place[2]!, place[3]!, place[0]!, place[3]!] : place, count = points.length / 2;
  for (let y = 0; y < height; y += 1) {
    const at: number[] = [];
    for (let i = 0; i < count; i += 1) { const j = (i + 1) % count, ay = points[i * 2 + 1]!, by = points[j * 2 + 1]!; if ((ay > y + 0.5) !== (by > y + 0.5)) at.push(points[i * 2]! + (y + 0.5 - ay) / (by - ay) * (points[j * 2]! - points[i * 2]!)); }
    at.sort((a, b) => a - b);
    for (let n = 0; n + 1 < at.length; n += 2) mark.fill(1, y * width + Math.max(0, Math.min(width, Math.round(at[n]!))), y * width + Math.max(0, Math.min(width, Math.round(at[n + 1]!))));
  }
}
function markThing(mark: Mark, { height, width }: Pixels, { box: { left, top }, pixels }: Thing): void {
  for (let y = Math.max(0, -top); y < Math.min(pixels.height, height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(pixels.width, width - left); x += 1) if (pixels.data[(y * pixels.width + x) * 4 + 3]! > 8) mark[(y + top) * width + x + left] = 1;
}
/** The pieces of a mark that lie apart from each other: what is nearly joined is one, for it has no ground of its own in between. */
function holesIn(mark: Mark, width: number, height: number): { readonly components: { readonly id: number; readonly pixels: number; readonly box: Area }[]; readonly labels: Int32Array } {
  const by = Math.max(4, Math.round(Math.max(width, height) / 160)), wide = Math.ceil(width / by), high = Math.ceil(height / by), cells = new Uint8Array(wide * high), cellOf = (p: number): number => Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by);
  mark.forEach((is, p) => { if (is) cells[cellOf(p)] = 1; });
  const found = labelComponents(cells, wide, high), count = new Uint32Array(found.components.length + 1), labels = Int32Array.from(mark, (is, p) => { const label = is ? found.labels[cellOf(p)]! : 0; count[label]! += 1; return label; });
  return { labels, components: found.components.map(({ box, id }) => ({ id, pixels: count[id]!, box: { x: box.x * by, y: box.y * by, width: Math.min(width - box.x * by, box.width * by), height: Math.min(height - box.y * by, box.height * by) } })) };
}

type Area = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
/** One hole with the ground around it. The other holes are none of its ground: their things still stand there. */
function partOf({ data, height, width }: Pixels, labels: Int32Array, stays: Uint8Array, id: number, { height: tall, width: long, x, y }: Area): { readonly left: number; readonly top: number; readonly image: Pixels; readonly roles: Uint8Array } {
  const more = Math.min(MOST_AROUND, Math.max(LEAST_AROUND, Math.round(AROUND * Math.max(long, tall)))), left = Math.max(0, x - more), top = Math.max(0, y - more), wide = Math.min(width, x + long + more) - left, high = Math.min(height, y + tall + more) - top;
  const part = new Uint8ClampedArray(wide * high * 4), roles = new Uint8Array(wide * high);
  for (let row = 0; row < high; row += 1) {
    const from = (row + top) * width + left;
    part.set(data.subarray(from * 4, (from + wide) * 4), row * wide * 4);
    for (let n = 0; n < wide; n += 1) { const label = labels[from + n]!; roles[row * wide + n] = label === 0 ? stays[from + n] ? FILL_IGNORED : FILL_KNOWN : label === id ? FILL_HOLE : FILL_IGNORED; }
  }
  return { left, top, image: { width: wide, height: high, data: part }, roles };
}

export const clearAway: ClearAway = async ({ keep, photo, places, things }, { fill }, signal) => {
  const no = (say: string) => ({ ok: false, say: `clear: ${say}`, usd: 0 }) as const, { height, width } = photo;
  if (!fill) return no(`the ground here is not even. ${NO_WAY}`);
  const drawn = new Uint8Array(width * height), lifted = new Uint8Array(width * height), stays = new Uint8Array(width * height);
  for (const one of keep) if ('pixels' in one) markThing(stays, photo, one); else markPlace(stays, photo, one);
  for (const place of places) markPlace(drawn, photo, place);
  for (const one of things) markThing(lifted, photo, one);
  // A box round a thing has its own room; an outline and a cut-out may miss some of it.
  const outlined = places.filter(({ length }) => length > 4), traced = new Uint8Array(width * height);
  for (const place of outlined) markPlace(traced, photo, place);
  for (const mark of [...(outlined.length ? [wholeMark(photo, traced, stays, true)] : []), ...(things.length ? [wholeMark(photo, lifted, stays, false)] : [])]) mark.forEach((is, p) => { if (is) drawn[p] = 1; });
  const { components, labels } = holesIn(drawn, width, height), all = components.reduce((sum, { pixels }) => sum + pixels, 0);
  if (!all) return no('this place is empty or lies outside of the photo.');
  if (all > MOST * drawn.length) return no(`it covers so much of the photo that too little is left to go on from. ${NO_WAY}`);
  const now: Pixels = { width, height, data: photo.data.slice() };
  // The largest last: the ground beside it is whole by then.
  for (const { box, id } of [...components].sort((a, b) => a.pixels - b.pixels)) {
    signal.throwIfAborted();
    const { image, left, roles, top } = partOf(now, labels, stays, id, box);
    takeShadow(image, roles);
    const filled = await fill(image, roles.slice(), signal);
    signal.throwIfAborted();
    if (!filled) return no(`there is too little ground around it to go on from. ${NO_WAY}`);
    for (let p = roles.indexOf(FILL_HOLE); p >= 0; p = roles.indexOf(FILL_HOLE, p + 1)) {
      const to = (Math.floor(p / image.width) + top) * width + (p % image.width) + left;
      labels[to] = 0;
      for (let c = 0; c < 3; c += 1) now.data[to * 4 + c] = filled[p * 4 + c]!;
    }
  }
  return { ok: true, made: now, said: `clear: ${countNoun(components.length, 'place')} filled from the ground around`, usd: 0 };
};
