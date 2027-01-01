/**
 * What cg.shadow reaches: the shadow of a thing by itself, in the pixels of the photo and past its edge where it falls so far, since the new ground may be larger. How it falls is read off
 * the shadow that the thing has in the photo, and where there is none, off the light on the thing. Several things on one clear page throw one each, all to one side.
 */
import { footShadow, OFF, shadow } from '@/lib/automation/programBox/kit/castShadow';
import { footOf } from '@/lib/automation/programBox/kit/lampShadow';
import { fallsAs, LEANS, lightSide, type Falls } from '@/lib/automation/programBox/kit/lightSide';
import { lightOver } from '@/lib/automation/programBox/kit/oneLight';
import { ownShadow } from '@/lib/automation/programBox/kit/ownShadow';
import { cut, type Picture } from '@/lib/automation/programBox/kit/pictures';

import type { DeskPicture, NamedTool } from '../pydesk/deskToolsPort';
import { thingsApart } from './thingsApart';

/** Goes into the print of each call: raise it when the same call gives another shadow. */
const MADE = 10;
const KINDS = ['own', 'contact', 'floor', 'wall'] as const;
const OUTSIDE = 'The photo ends at the foot of the thing, so no shadow on a floor can be seen.';
/** A photo has a ground of its own, that could tell of its shadow, where so much around the thing is not see-through. */
const GROUND = 0.98, HALF = 128;
/** A shadow that lies less to one side than this is that of a room with light from all sides. Where the thing itself is lit from one, by at least so much, it goes by that, or it would fall toward the light that one sees. */
const EVEN = 0.28, ONE_SIDE = 0.35;
/** As strong is the shadow below a thing that floats, where nobody says it: light comes in under it from all sides. */
const FLOATING = 0.28;
const isIn = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && value >= least && value <= most;
const orNone = (value: unknown, least: number, most: number): value is number | null => value === null || isIn(value, least, most);

/** The thing in a picture as large as its photo. Its rim keeps the colors of the old ground: a shadow goes by the shape, and the light is read farther in. A mask comes as a picture a quarter as wide. */
function thingIn({ data, height, width }: DeskPicture, mask: DeskPicture): { readonly of: Picture; readonly thing: Picture & { readonly name: string }; readonly hasGround: boolean } {
  const own = data.slice();
  let free = 0, seen = 0;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0, from = y * mask.width * 4; x < width; x += 1, at += 4) {
    const cover = mask.data[from + x]!, alpha = data[at]!;
    if (!cover) { free += 1; if (alpha > 250) seen += 1; }
    own[at] = alpha === 255 ? cover : Math.round(cover * alpha / 255);
  }
  return { of: { width, height, left: 0, top: 0, data }, thing: { width, height, left: 0, top: 0, data: own, name: 'it' }, hasGround: free > 0 && seen > free * GROUND };
}
/** Whether the picture ends where this thing does: then its foot is not seen. */
function endsBelow({ data, height, top, width }: Picture, end: number): boolean {
  if (top + height < end) return false;
  for (let at = (height - 1) * width * 4 + 3; at < data.length; at += 4) if (data[at]! >= HALF) return true;
  return false;
}
/** All of them in one: where two lie over each other, each takes its share of the light that the other leaves. */
function joined(all: readonly Picture[]): { readonly dark: Uint8Array; readonly left: number; readonly top: number; readonly width: number; readonly height: number } {
  const left = Math.min(...all.map((one) => one.left)), top = Math.min(...all.map((one) => one.top)), width = Math.max(...all.map((one) => one.left + one.width)) - left, height = Math.max(...all.map((one) => one.top + one.height)) - top, dark = new Uint8Array(width * height);
  for (const one of all) for (let y = 0, at = 3; y < one.height; y += 1) for (let x = 0, to = (y + one.top - top) * width + one.left - left; x < one.width; x += 1, at += 4, to += 1) dark[to] = all.length === 1 ? one.data[at]! : Math.round(255 - (255 - dark[to]!) * (255 - one.data[at]!) / 255);
  return { dark, left, top, width, height };
}

/** `stands`: it begins at the foot of the thing, also where that floats in its photo. */
export const shadowTool: NamedTool = ({ kind, softer, stands, strength, toRight }, [photo, mask, ...more]) => {
  if (!photo || more.length || mask?.width !== Math.ceil(photo.width / 4) || mask.height !== photo.height || !KINDS.includes(kind as typeof KINDS[number])) return null;
  if (!orNone(toRight, -2, 2) || !orNone(strength, 0, 1) || !isIn(softer, 0.1, 10) || typeof stands !== 'boolean') return null;
  return {
    args: { made: MADE, kind, softer, stands, strength, toRight },
    make: ([own, cover]) => {
      const { hasGround, of, thing } = thingIn(own!, cover!), none = (why: string) => Promise.resolve({ value: { why }, blocks: [] });
      // Each cut to what is in it: on a wall a shadow goes by the size of its picture.
      const all = (kind === 'floor' || kind === 'contact' ? thingsApart(thing) : [thing]).map((one) => cut(one)), things = kind === 'wall' ? all : all.filter((one) => !endsBelow(one, thing.height));
      if (!things.length) return none(OUTSIDE);
      const its = kind !== 'contact' && hasGround ? ownShadow(of, [thing]) : { why: 'the picture has no ground of its own, so no shadow is to be seen in it' };
      if (kind === 'own' && 'why' in its) return none(`${its.why[0]!.toUpperCase()}${its.why.slice(1)}.`);
      const { says, side } = things.length > 1 ? lightOver(things) : { says: null, side: lightSide(things[0]!) }, seen = 'shadow' in its && kind !== 'own' ? fallsAs(its.shadow, thing) : null;
      const isSeen = seen !== null && (seen.above > 0 || Math.abs(seen.toRight) >= EVEN || Math.abs(side) < ONE_SIDE), falls: Falls = isSeen ? seen : { toRight: -side * LEANS, above: 0 }, way = toRight ?? falls.toRight;
      const above = things.length > 1 ? 0 : falls.above, floats = above > 0 && !stands, much = strength ?? (floats && kind === 'floor' ? FLOATING : undefined), how = { softer, ...(much === undefined ? {} : { strength: much }) };
      const cast = (one: Picture): Picture => (kind === 'contact' ? footShadow(one, much) : kind === 'wall' ? shadow(one, { ...how, on: 'wall', toRight: toRight ?? (way <= -EVEN ? -OFF : OFF) }) : shadow(one, { ...how, above: floats ? above : 0, toRight: way }));
      const { dark, ...place } = joined(kind === 'own' && 'shadow' in its ? [its.shadow] : things.map(cast)), feet = kind === 'wall' || floats ? [] : things.flatMap((one) => (footOf(one) ?? []).map((x) => x + one.left));
      // `toRight` and `above`: as the photo has it, whatever was asked. `told`: by what that is known. `isSplit`: some of the things are lit from the other side. `foot`: from which column to which all of them stand on the floor.
      return Promise.resolve({ value: { why: null, ...place, toRight: falls.toRight, above: Math.round(above), told: isSeen ? 'shadow' : side ? 'thing' : null, isSplit: says !== null && !isSeen, foot: feet.length ? [Math.min(...feet), Math.max(...feet)] : null }, blocks: [dark] });
    },
    sizes: ({ height, why, width }) => (why === null ? [Number(width) * Number(height)] : []),
  };
};
