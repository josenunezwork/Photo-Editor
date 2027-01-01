/** The soft shadow of a thing that stands on a floor or hangs on a wall. Apart from setting it down (setting.ts): the last look needs only this. */
import { lampShadow, type Lamp } from './lampShadow';
import { LEANS, lightSide } from './lightSide';
import { blankPicture, checkedPicture, inRange, type Picture } from './pictures';
import type { Named } from './setting';
import { markShadow } from './whole';

export interface Shadow extends Picture { readonly name: string }

/** The line on which the lowest solid pixels lie, from the picture's own top. */
export function lowest({ data, height, width }: Picture): number {
  for (let y = height - 1; y >= 0; y -= 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! >= 128) return y + 1;
  return height;
}

/** Three passes of a mean, along the rows and along the columns: as good as a soft light. */
function blurred(of: Float32Array, width: number, height: number, by: number): void {
  const many = 2 * by + 1, line = new Float32Array(width), sums = new Float64Array(width), nothing = new Float32Array(width), /** The rows as they were, as far back as the mean reaches. */ was = Array.from({ length: by + 1 }, () => new Float32Array(width));
  for (let pass = 0; pass < 3; pass += 1) {
    for (let y = 0; y < height; y += 1) {
      const row = of.subarray(y * width, (y + 1) * width);
      let sum = 0;
      for (let i = 0; i <= Math.min(by, width - 1); i += 1) sum += row[i]!;
      for (let i = 0; i < width; i += 1) { line[i] = sum / many; sum += (i + by + 1 < width ? row[i + by + 1]! : 0) - (i - by >= 0 ? row[i - by]! : 0); }
      row.set(line);
    }
    // All columns side by side: a walk down each of them would wait for memory at every step.
    sums.fill(0);
    for (let y = 0; y <= Math.min(by, height - 1); y += 1) for (let x = 0, p = y * width; x < width; x += 1, p += 1) sums[x]! += of[p]!;
    for (let y = 0; y < height; y += 1) {
      const row = of.subarray(y * width, (y + 1) * width), next = y + by + 1 < height ? of.subarray((y + by + 1) * width, (y + by + 2) * width) : nothing;
      was[y % (by + 1)]!.set(row);
      const last = y - by >= 0 ? was[(y - by) % (by + 1)]! : nothing;
      for (let x = 0; x < width; x += 1) { row[x] = sums[x]! / many; sums[x]! += next[x]! - last[x]!; }
    }
  }
}

/** Soft shadow of a hanging frame: its own shape shifted slightly down and right, fading out within about 5 % of its size. */
function wallShadow(thing: Named, strength: number, toRight: number): Shadow {
  const { data, height, left, top, width } = checkedPicture(thing);
  const size = Math.max(width, height), drop = Math.max(2, Math.round(size * 0.015));
  const rightShift = toRight === 0 ? 0 : Math.round(drop * toRight / 0.3);
  const soft = Math.max(2, Math.round(size * 0.02));
  // Keep transparent margin well beyond the 5 % fade-out so pixels inspected far from the frame stay in bounds.
  const room = Math.max(soft * 4, Math.round(size * 0.22));
  const across = width + room * 2, down = height + room * 2, wide = new Float32Array(across * down);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) wide[(y + room) * across + x + room] = data[(y * width + x) * 4 + 3]! / 255;
  blurred(wide, across, down, soft);
  const out = new Uint8ClampedArray(across * down * 4);
  for (let p = 0; p < across * down; p += 1) out[p * 4 + 3] = Math.round(255 * Math.min(0.85, strength * wide[p]!));
  return markShadow({ width: across, height: down, left: left + rightShift - room, top: top + drop - room, data: out, name: `Shadow of ${thing.name ?? 'it'}` });
}

/** How soft a shadow on the floor is by itself, of the longer side of its thing. */
export const SOFT = 0.025;
/** By itself a shadow on the floor is so dark, and one on a wall. */
const USUAL = 0.72, ON_WALL = 0.5;
/** A shadow that is told to fall by 1 to the right goes half as far there as its thing is high. */
const HALF = 0.5;
/** The lamp stands before the thing a little, and it is as wide as this for each pixel of height. */
const BACK = 0.25, WIDE = 0.45;
/** How far a shadow on a wall is off to the side, where nobody says it and the thing does not tell. */
export const OFF = 0.3;

/** Up to this share of its height a thing darkens the floor right at its foot. */
const LOW = 0.12;

/** On the floor it is thrown by a wide lamp and the light of the room (lampShadow.ts). */
function floorShadow(thing: Named, lamp: Omit<Lamp, 'back'>): Shadow {
  const { left, top } = checkedPicture(thing), name = `Shadow of ${thing.name ?? 'it'}`, thrown = lamp.strength > 0 ? lampShadow(thing, { ...lamp, back: BACK, strength: lamp.strength / USUAL }) : null;
  if (!thrown) return markShadow({ ...blankPicture(1, 1, left, top), name });
  const { dark, each, height: h, width: w } = thrown;
  let from = w, to = -1, begins = h, ends = -1;
  for (let p = 0; p < dark.length; p += 1) if (dark[p]! > 0) { const x = p % w, y = (p - x) / w; if (x < from) from = x; if (x > to) to = x; if (y < begins) begins = y; ends = y; }
  if (to < 0) return markShadow({ ...blankPicture(1, 1, left, top), name });
  // One cell more on each side, where it has run out.
  const x0 = Math.floor(thrown.left + (from - 1) * each), y0 = Math.floor(thrown.top + (begins - 1) * each), width = Math.ceil(thrown.left + (to + 2) * each) - x0, height = Math.ceil(thrown.top + (ends + 2) * each) - y0, data = new Uint8ClampedArray(width * height * 4);
  const columns = Float32Array.from({ length: width }, (_, x) => Math.min(w - 1, Math.max(0, (x + x0 + 0.5 - thrown.left) / each - 0.5)));
  for (let y = 0, at = 3; y < height; y += 1) {
    const v = Math.min(h - 1, Math.max(0, (y + y0 + 0.5 - thrown.top) / each - 0.5)), j = Math.floor(v), dv = v - j, above = j * w, below = Math.min(h - 1, j + 1) * w;
    for (let x = 0; x < width; x += 1, at += 4) { const u = columns[x]!, i = Math.floor(u), du = u - i, k = Math.min(w - 1, i + 1); data[at] = 255 * ((dark[above + i]! * (1 - du) + dark[above + k]! * du) * (1 - dv) + (dark[below + i]! * (1 - du) + dark[below + k]! * du) * dv); }
  }
  return markShadow({ width, height, left: left + x0, top: top + y0, data, name });
}

export interface ShadowHow {
  readonly on?: 'floor' | 'wall';
  /** 0 to 1. */
  readonly strength?: number;
  /** -2 to 2, below 0 it falls to the left. Without it it falls away from the light that is seen on the thing. */
  readonly toRight?: number;
  /** So many times as soft on the floor. */
  readonly softer?: number;
  /** How far above its floor the thing hangs, in its pixels. */
  readonly above?: number;
}
/** To where a shadow falls when the light comes from that side of the thing. */
export const awayFrom = (side: number, on: ShadowHow['on']): number => (on === 'wall' ? (side > 0 ? -OFF : OFF) : -side * LEANS);
interface Cast { readonly thing: Named; readonly how: ShadowHow; readonly side: number }
const casts = new WeakMap<Picture, Cast>();
/** Of a shadow that nobody told where to fall: what threw it, and from which side that is lit. */
export const castOf = (picture: Picture): Cast | undefined => casts.get(picture);

/** The soft shadow of a thing that stands on a floor (default) or hangs on a wall (`on: 'wall'`). Add it before the thing. */
export function shadow(thing: Named, how: ShadowHow = {}): Shadow {
  const { above = 0, on, softer = 1, strength = on === 'wall' ? ON_WALL : USUAL, toRight } = how;
  inRange(strength, 0, 1, 'shadow(thing, {strength})');
  if (toRight !== undefined) inRange(toRight, -2, 2, 'shadow(thing, {toRight})');
  if (on !== undefined && on !== 'floor' && on !== 'wall') throw new Error(`shadow(thing, { on }) takes 'floor' or 'wall', not ${String(on)}.`);
  const side = toRight === undefined ? lightSide(checkedPicture(thing)) : 0, way = toRight ?? awayFrom(side, on);
  const made = on === 'wall' ? wallShadow(thing, strength, way) : floorShadow(thing, { above, right: way * HALF, strength, wide: WIDE * softer });
  if (toRight === undefined) casts.set(made, { thing, how, side });
  return made;
}
/** Only the soft dark line where a thing touches its floor. */
export const footShadow = (thing: Named, strength = USUAL): Shadow => floorShadow(thing, { above: 0, low: LOW, right: 0, strength: inRange(strength, 0, 1, 'footShadow(thing, strength)'), wide: 0 });
