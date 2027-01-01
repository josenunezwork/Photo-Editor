/**
 * What cg.shadow reaches: the shadow of a thing by itself, in the pixels of the photo and past its edge where it falls so far, since the new ground may be larger. How it falls is read off
 * the shadow that the thing has in the photo, and where there is none, off the light on the thing.
 */
import { footShadow, OFF, shadow } from '@/lib/automation/programBox/kit/castShadow';
import { fallsAs, LEANS, lightSide, type Falls } from '@/lib/automation/programBox/kit/lightSide';
import { ownShadow } from '@/lib/automation/programBox/kit/ownShadow';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

import type { DeskPicture, NamedTool } from '../pydesk/deskToolsPort';

/** Goes into the print of each call: raise it when the same call gives another shadow. */
const MADE = 3;
const KINDS = ['own', 'contact', 'floor', 'wall'] as const;
const OUTSIDE = 'The photo ends at the foot of the thing, so no shadow on a floor can be seen.';
/** A photo has a ground of its own, that could tell of its shadow, where so much around the thing is not see-through. */
const GROUND = 0.98, HALF = 128;
const isIn = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && value >= least && value <= most;
const orNone = (value: unknown, least: number, most: number): value is number | null => value === null || isIn(value, least, most);

/** The thing in a picture as large as its photo. Its rim keeps the colors of the old ground: a shadow goes by the shape, and the light is read farther in. A mask comes as a picture a quarter as wide. */
function thingIn({ data, height, width }: DeskPicture, mask: DeskPicture): { readonly of: Picture; readonly thing: Picture & { readonly name: string }; readonly endsBelow: boolean; readonly hasGround: boolean } {
  const own = data.slice();
  let free = 0, seen = 0, endsBelow = false;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0, from = y * mask.width * 4; x < width; x += 1, at += 4) {
    const cover = mask.data[from + x]!, alpha = data[at]!;
    if (!cover) { free += 1; if (alpha > 250) seen += 1; }
    own[at] = alpha === 255 ? cover : Math.round(cover * alpha / 255);
    if (y === height - 1 && own[at]! >= HALF) endsBelow = true;
  }
  return { of: { width, height, left: 0, top: 0, data }, thing: { width, height, left: 0, top: 0, data: own, name: 'it' }, endsBelow, hasGround: free > 0 && seen > free * GROUND };
}

/** `turned`: it falls to the other side than the photo says, because the light on its new ground comes from there. */
export const shadowTool: NamedTool = ({ kind, softer, strength, toRight, turned }, [photo, mask, ...more]) => {
  if (!photo || more.length || mask?.width !== Math.ceil(photo.width / 4) || mask.height !== photo.height || !KINDS.includes(kind as typeof KINDS[number])) return null;
  if (!orNone(toRight, -2, 2) || !orNone(strength, 0, 1) || !isIn(softer, 0.1, 10) || typeof turned !== 'boolean') return null;
  return {
    args: { made: MADE, kind, softer, strength, toRight, turned },
    make: ([own, cover]) => {
      const { endsBelow, hasGround, of, thing } = thingIn(own!, cover!), none = (why: string) => Promise.resolve({ value: { why }, blocks: [] });
      if (kind !== 'wall' && endsBelow) return none(OUTSIDE);
      const its = kind !== 'contact' && hasGround ? ownShadow(of, [thing]) : { why: 'the picture has no ground of its own, so no shadow is to be seen in it' };
      if (kind === 'own' && 'why' in its) return none(`${its.why[0]!.toUpperCase()}${its.why.slice(1)}.`);
      const side = lightSide(thing), falls: Falls = 'shadow' in its && kind !== 'own' ? fallsAs(its.shadow, thing) : { toRight: -side * LEANS, above: 0 }, way = turned ? -falls.toRight : falls.toRight;
      const how = { softer, ...(strength === null ? {} : { strength }) };
      const made = kind === 'own' && 'shadow' in its ? its.shadow : kind === 'contact' ? footShadow(thing, strength ?? undefined) : kind === 'wall' ? shadow(thing, { ...how, on: 'wall', toRight: toRight ?? (way < 0 ? -OFF : OFF) }) : shadow(thing, { ...how, above: falls.above, toRight: toRight ?? way });
      const { data, height, left, top, width } = made, dark = new Uint8Array(width * height);
      for (let p = 0; p < dark.length; p += 1) dark[p] = data[p * 4 + 3]!;
      // `toRight`: as the photo has it, whatever was asked. `told`: by what that is known.
      return Promise.resolve({ value: { why: null, left, top, width, height, toRight: falls.toRight, above: Math.round(falls.above), told: 'shadow' in its ? 'shadow' : side ? 'thing' : null }, blocks: [dark] });
    },
    sizes: ({ height, why, width }) => (why === null ? [Number(width) * Number(height)] : []),
  };
};
