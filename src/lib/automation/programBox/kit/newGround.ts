/** A new even ground behind things of a photo. They stay just where and as large as they are, or are set anew where the wish left that open (setAnew.ts). */
import type { BoxStart } from '@/lib/automation/programBox/programBox';

import { awayFrom } from './castShadow';
import type { Doc } from './kit';
import { withoutRoomLight } from './like';
import { lightOver } from './oneLight';
import { ownShadow } from './ownShadow';
import { checkedPicture, fill, type Picture } from './pictures';
import { seeThrough } from './seeThrough';
import { isSetAnew, setAnew } from './setAnew';
import { shadow, type Named } from './setting';
import { diesOut } from './shadowDiesOut';
import { liesInPhoto } from './withoutHaze';

/** `tell` hears `isGood` where the words are no warning. `on`: a new shadow, and where it falls; false for none; not given, the one of the photo. `light: 'even'`: the colored light of the old room comes off the thing. `clear`: where in the photo it is glass or clear plastic, so that the new ground shows through. */
export interface GroundOptions { readonly on?: 'floor' | 'wall' | false; readonly light?: 'even'; readonly clear?: unknown; /** The wish leaves size and place open: the name of the thing there, true where it has none. */ readonly open?: string | boolean }

export function newGround(newFile: (size: { width: number; height: number }) => Doc, photo: Picture, things: Named | readonly Named[], color: string, { clear, light, on, open }: GroundOptions = {}, tell: (words: string, isGood?: boolean) => void = () => undefined, leftOpen?: BoxStart['leftOpen']): Picture {
  const { height, left = 0, top = 0, width } = checkedPicture(photo), here = { ...photo, left: 0, top: 0 }, all = (Array.isArray(things) ? things as readonly Named[] : [things as Named]).map((one): Named => { const { left: x, top: y } = checkedPicture(one); return { ...one, left: x - left, top: y - top }; });
  const place = '`newGround(photo, thing, color)`: ';
  if (!all.length) throw new Error(`${place}it needs what cutOut gave of that photo.`);
  if (on !== undefined && on !== false && on !== 'floor' && on !== 'wall') throw new Error(`${place}on is 'floor', 'wall' or false, not ${String(on)}.`);
  if (light !== undefined && light !== 'even') throw new Error(`${place}light is 'even' or not given, not ${String(light)}.`);
  const outside = all.find((one) => one.left < -1 || one.top < -1 || one.left + one.width > width + 1 || one.top + one.height > height + 1);
  if (outside) throw new Error(`${place}“${outside.name ?? 'the thing'}” does not lie in that photo. Give it as cutOut gave it of this very photo; to set it elsewhere take \`stand\`.`);
  const doc = newFile({ width, height });
  doc.add(fill(width, height, color), { name: 'Ground' });
  const anew = isSetAnew(leftOpen, open) && clear === undefined ? setAnew(here, light ? all.map((one) => withoutRoomLight(here, one) ?? one) : all) : null;
  /** All to one side: they stood in one light. */
  const castNew = (standing: readonly Named[]): void => { const toRight = awayFrom(lightOver(standing).side, on || 'floor'); for (const one of standing) { const under = diesOut(shadow(one, { on: on || 'floor', toRight }), one, { width, height }, on || 'floor'); doc.add(under, { name: under.name, empty: true }); } };
  if (anew) {
    if (on !== false) castNew(anew);
    for (const one of anew) doc.add(one, { name: one.name ?? 'Thing' });
    return doc.draw();
  }
  // A thing that the photo ends at the bottom has its foot outside: no shadow of it can be seen.
  const standing = all.filter((one) => on === 'wall' || !one.cutOff?.includes('bottom'));
  if (on !== false && standing.length) {
    const own = on !== undefined ? null : standing.length < all.length || !standing.every((one) => liesInPhoto(here, one, 2)) ? { why: 'it does not stand as it stood in the photo' } : ownShadow(here, all);
    if (own && 'shadow' in own) { doc.add(diesOut(own.shadow, all, { width, height }), { name: own.shadow.name, empty: true }); tell('newGround: the shadow is the photo’s own. {on: \'floor\'} casts a new one in its place, {on: false} leaves it out.', true); }
    else { castNew(standing); if (own) tell(`newGround: the shadow is a new one, not the photo’s: ${own.why}.`); }
  }
  let opened = 0;
  for (const one of all) {
    const seen = seeThrough(here, one, clear), plain = light ? withoutRoomLight(here, seen.thing) : null;
    opened += seen.share;
    if (light && !plain) tell(`newGround: the old ground shows no colored light, or has that color itself, so “${one.name ?? 'the thing'}” keeps its light.`);
    doc.add(plain ?? seen.thing, { name: one.name ?? 'Thing' });
  }
  if (clear !== undefined && !opened) tell('newGround: nothing could be made clear at that place; the old ground is still seen in it.');
  return doc.draw();
}
