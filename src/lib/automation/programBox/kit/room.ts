/** Where the words of a design may grow: up to the edge of what they lie on, to their neighbors, and on a photo only over calm ground. */
import type { Layer } from './kit';
import { Calm } from './lettering/place';
import type { Box, Picture } from './pictures';

export interface Placed { readonly layer: Layer; readonly box: Box }
export interface Room { readonly inside: Box; /** The plate or button they lie on. */ readonly plate: Placed | null; /** How far all that lies below them can give way. */ readonly gives: number }
const wide = ({ left, right }: Box): number => right - left, high = ({ bottom, top }: Box): number => bottom - top;
export const holds = (outer: Box, inner: Box, slack = 1): boolean => inner.left >= outer.left - slack && inner.right <= outer.right + slack && inner.top >= outer.top - slack && inner.bottom <= outer.bottom + slack;
export const meets = (one: Box, other: Box): boolean => one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom;
const boxOf = ({ bottom, left, right, top }: Layer): Box => ({ left, top, right, bottom });

/** Every layer that shows something, top first, without groups. */
export const placedIn = (all: readonly Layer[]): Placed[] => all.filter((layer) => !layer.inside && layer.shown && layer.width > 0 && layer.kind !== 'adjustment').map((layer) => ({ layer, box: boxOf(layer) }));

/** What fills the canvas, or nearly. A photo over its upper half is a neighbor like any other: words must not run onto it. */
export const isGround = ({ box }: Placed, width: number, height: number): boolean => wide(box) >= width * 0.95 && high(box) >= height * 0.95;
/** From one side of the canvas to the other: in another format it does so again. */
export const isBand = (one: Placed, width: number, height: number): boolean => !isGround(one, width, height) && wide(one.box) >= width * 0.98 && high(one.box) >= height * 0.2;
/** How restless a photo is under some words; 0 is even. */
export const roughUnder = (photo: Placed, { bottom, left, right, top }: Box): number => calmOf(photo, photo.layer.picture()).at({ left: left - photo.box.left, right: right - photo.box.left, top: top - photo.box.top, bottom: bottom - photo.box.top }).rough;

/** The same for the worst part of some words, about as wide as two letters: a lamp under one word of five is lost in the mean. */
export function roughestUnder(photo: Placed, { bottom, left, right, top }: Box): number {
  const count = Math.max(1, Math.round((right - left) / Math.max(1, bottom - top) / 1.5)), step = (right - left) / count;
  return Math.max(...Array.from({ length: count }, (_, n) => roughUnder(photo, { top, bottom, left: left + n * step, right: left + (n + 1) * step })));
}

const calms = new WeakMap<object, Calm>();
/** The calm of a photo is reckoned once, however many words lie on it. */
function calmOf({ layer }: Placed, picture: Picture): Calm {
  const known = calms.get(layer.record);
  if (known) return known;
  const made = new Calm(picture);
  calms.set(layer.record, made);
  return made;
}

/** How far a design keeps away from its own edges. */
export function marginOf(placed: readonly Placed[], width: number, height: number): number {
  const free = placed.filter((one) => !isGround(one, width, height)).map(({ box }) => Math.min(box.left, box.top, width - box.right, height - box.bottom)).filter((gap) => gap > 0), least = Math.min(width, height);
  return Math.round(Math.min(least * 0.08, Math.max(least * 0.025, Math.min(least * 0.08, ...free))));
}

export function roomOf(own: Placed, placed: readonly Placed[], width: number, height: number): Room {
  const { box } = own, at = placed.indexOf(own), below = placed.slice(at + 1), margin = marginOf(placed, width, height);
  const plate = below.filter((one) => holds(one.box, box, 2) && !isGround(one, width, height) && ['shape', 'fill', 'picture', 'smart object'].includes(one.layer.kind)).sort((a, b) => wide(a.box) * high(a.box) - wide(b.box) * high(b.box))[0] ?? null;
  const outer = plate?.box ?? { left: 0, top: 0, right: width, bottom: height }, gaps = [box.left - outer.left, outer.right - box.right], pad = plate ? Math.max(3, Math.min(...gaps, high(outer) * 0.3, wide(outer) * 0.12)) : Math.max(0, Math.min(margin, ...gaps)), stand = plate ? Math.max(2, Math.min(box.top - outer.top, outer.bottom - box.bottom, high(outer) * 0.14)) : margin;
  const inside = { left: outer.left + pad, right: outer.right - pad, top: Math.min(box.top, outer.top + stand), bottom: Math.max(box.bottom, outer.bottom - stand) }, gap = Math.max(6, Math.min(high(box) * 0.4, margin * 0.6));
  const others = placed.filter((one) => one !== own && one !== plate && !isGround(one, width, height) && !holds(one.box, box, 2) && !(plate && !holds(plate.box, one.box, 2) && !meets(plate.box, one.box)));
  for (const { box: other } of others) if (other.top < box.bottom && other.bottom > box.top && !meets(other, box)) {
    if (other.left >= box.right) inside.right = Math.min(inside.right, Math.max(box.right, other.left - gap));
    else inside.left = Math.max(inside.left, Math.min(box.left, other.right + gap));
  }
  for (const { box: other } of others) if (other.left < inside.right && other.right > inside.left && !meets(other, box)) {
    if (other.top >= box.bottom) inside.bottom = Math.min(inside.bottom, Math.max(box.bottom, other.top - gap));
    else if (other.bottom <= box.top) inside.top = Math.max(inside.top, Math.min(box.top, other.bottom + gap));
  }
  if (!plate) for (const photo of below.filter((one) => one.layer.kind === 'picture' && holds(one.box, box, 2) && isGround(one, width, height))) {
    const calm = calmOf(photo, photo.layer.picture()), here = (part: Box): number => calm.at({ left: part.left - photo.box.left, right: part.right - photo.box.left, top: part.top - photo.box.top, bottom: part.bottom - photo.box.top }).rough, limit = Math.max(0.03, here(box) * 1.6), step = Math.max(4, Math.round(calm.cell));
    // Step by step away from the old words, as long as the photo is no more restless there than under them.
    const go = (side: 'left' | 'right' | 'top' | 'bottom', by: number): void => {
      let reached = box[side];
      for (let next = reached + by; by > 0 ? next <= inside[side] : next >= inside[side]; next += by) {
        const strip = side === 'left' || side === 'right' ? { ...box, left: Math.min(reached, next), right: Math.max(reached, next) } : { ...box, top: Math.min(reached, next), bottom: Math.max(reached, next) };
        if (here(strip) > limit) break;
        reached = next;
      }
      inside[side] = by > 0 ? Math.min(inside[side], Math.max(reached, box[side])) : Math.max(inside[side], Math.min(reached, box[side]));
    };
    go('right', step); go('left', -step); go('bottom', step); go('top', -step);
  }
  // What lies below goes further down for a second line, all of it together, as long as the design keeps its margin.
  const lower = plate ? [] : placed.filter((one) => one !== own && !isGround(one, width, height) && one.box.top >= box.bottom - 2), gives = lower.length ? Math.max(0, height - margin - Math.max(...lower.map((one) => one.box.bottom))) : 0;
  return { inside: { ...inside, bottom: inside.bottom + gives }, plate, gives };
}
