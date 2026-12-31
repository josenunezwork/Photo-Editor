/** A new even ground behind things that stay just where, and just as large as, they are in their photo. */
import type { Doc } from './kit';
import { withoutRoomLight } from './like';
import { checkedPicture, fill, type Picture } from './pictures';
import { shadow, type Named } from './setting';

/** `on`: where the shadow falls; false for none. `light: 'even'`: the colored light of the old room comes off the thing. */
export interface GroundOptions { readonly on?: 'floor' | 'wall' | false; readonly light?: 'even' }

export function newGround(newFile: (size: { width: number; height: number }) => Doc, photo: Picture, things: Named | readonly Named[], color: string, { light, on = 'floor' }: GroundOptions = {}, tell: (words: string) => void = () => undefined): Picture {
  const { height, left = 0, top = 0, width } = checkedPicture(photo), all = (Array.isArray(things) ? things as readonly Named[] : [things as Named]).map((one): Named => { const { left: x, top: y } = checkedPicture(one); return { ...one, left: x - left, top: y - top }; });
  const place = '`newGround(photo, thing, color)`: ';
  if (!all.length) throw new Error(`${place}it needs what cutOut gave of that photo.`);
  if (on !== false && on !== 'floor' && on !== 'wall') throw new Error(`${place}on is 'floor', 'wall' or false, not ${String(on)}.`);
  if (light !== undefined && light !== 'even') throw new Error(`${place}light is 'even' or not given, not ${String(light)}.`);
  const outside = all.find((one) => one.left < -1 || one.top < -1 || one.left + one.width > width + 1 || one.top + one.height > height + 1);
  if (outside) throw new Error(`${place}“${outside.name ?? 'the thing'}” does not lie in that photo. Give it as cutOut gave it of this very photo; to set it elsewhere take \`stand\`.`);
  const doc = newFile({ width, height });
  doc.add(fill(width, height, color), { name: 'Ground' });
  // A thing that the photo ends at the bottom has its foot outside: no shadow of it can be seen.
  if (on) for (const one of all) if (on === 'wall' || !one.cutOff?.includes('bottom')) { const under = shadow(one, { on }); doc.add(under, { name: under.name }); }
  for (const one of all) {
    const plain = light ? withoutRoomLight({ ...photo, left: 0, top: 0 }, one) : null;
    if (light && !plain) tell(`newGround: the old ground shows no colored light, or has that color itself, so “${one.name ?? 'the thing'}” keeps its light.`);
    doc.add(plain ?? one, { name: one.name ?? 'Thing' });
  }
  return doc.draw();
}
