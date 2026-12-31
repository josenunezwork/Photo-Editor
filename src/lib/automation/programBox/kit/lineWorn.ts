/** What a step of a line set around its thing, a rim or a glow, so that it goes along where the thing goes; and whether something was laid beside the thing, which a new ground covers. */
import type { Thing } from './linePieces';
import { back, coverBy, isHere, thenBy, type Way } from './lineWays';
import { Mask, maskOf } from './maskOf';
import { cut, inkBox, type Picture } from './pictures';

/** `cover`: the thing and all that was set around it, in the photo as it is now; `over`: the same as a picture, as long as `photo` is that photo. */
export interface Worn { readonly cover: Mask; readonly over: Picture | null; readonly photo: Picture | null }
interface Lying { readonly photo: Picture; readonly on: unknown; readonly way: Way; readonly worn?: Worn | undefined }

export const wornBy = (over: Picture, photo: Picture): Worn => ({ cover: maskOf(photo, over), over, photo });

/** After a step: it stays with the thing it was set around, and goes along with a photo that was turned or cut. */
export function wornOn(was: Lying, now: Lying): Worn | undefined {
  const { worn } = was;
  if (!worn || now.on === null) return undefined;
  if (now.way.every((one, n) => one === was.way[n])) return now.on === was.on && worn.cover.width === now.photo.width && worn.cover.height === now.photo.height ? worn : undefined;
  const by = isHere(was.way) ? now.way : thenBy(back(was.way), now.way);
  return { cover: new Mask(now.photo, coverBy(by, worn.cover, now.photo)), over: null, photo: null };
}

/** `thing`: by itself, as it is without. */
export function wornThing({ cover, over, photo: made }: Worn, photo: Picture, thing: Thing): Thing {
  const { cutOff, name } = thing, whole = maskOf(photo, cover).cut(name), ink = over && made === photo ? inkBox(over) : null;
  if (!ink) return { ...whole, ...(cutOff ? { cutOff } : {}) };
  const { data, height, width } = cut(over!, ink);
  return { ...thing, width, height, data, left: ink.left + (photo.left || 0), top: ink.top + (photo.top || 0), foot: ink.bottom + (photo.top || 0) };
}

/** So many of its pixels may lie beside the thing before it is lost under a new ground: the soft edge of what stands on the thing. */
const MOST_BESIDE = 0.02;
/** Whether what a step changed lies beside the thing that the line is for. */
export function liesAround({ on, photo }: Pick<Lying, 'on' | 'photo'>, now: Picture): boolean {
  if (typeof on !== 'object' || on === null || !('data' in on) || now.width !== photo.width || now.height !== photo.height) return true;
  const one = new Uint32Array(photo.data.buffer, photo.data.byteOffset, photo.width * photo.height), other = new Uint32Array(now.data.buffer, now.data.byteOffset, one.length), { data } = maskOf(photo, on);
  let all = 0, beside = 0;
  for (let p = 0; p < one.length; p += 1) if (one[p] !== other[p]) { all += 1; if (data[p]! < 128) beside += 1; }
  return beside > all * MOST_BESIDE;
}
