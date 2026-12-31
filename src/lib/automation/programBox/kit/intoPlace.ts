/** Another photo in the place of the old one: a frame is filled and stays a frame, and a thing without ground stands where the old one stood. */
import { nameKey } from '@/lib/automation/programBox/fileNames';

import { widen } from './ground';
import type { Layer } from './kit';
import { Calm } from './lettering/place';
import { looseThing } from './looseThing';
import { cut, resize, type Picture } from './pictures';
import { things } from './things';

export const PICTURE = /\.(?:png|jpe?g|webp|tiff?|heic)$/iu;

/** The photos a cell means: by its name, with its ending or without, and in its folder when it names one. */
export function photosFor(names: readonly string[], cell: string): string[] {
  const wanted = nameKey(cell.trim()).replaceAll('\\', '/').replace(/^\.?\//u, ''), bare = (name: string): string => name.replace(PICTURE, '');
  if (!wanted) return [];
  const all = names.filter((name) => PICTURE.test(name)), alike = (name: string, own: string): boolean => name === own || bare(name) === own, exact = all.filter((name) => alike(nameKey(name), wanted));
  // An address of the web or of another disk says nothing of the folders here.
  const isElsewhere = /^(?:https?:|[a-z]:|users\/|volumes\/)/u.test(wanted), own = isElsewhere ? wanted.split('/').at(-1)!.replace(/[?#].*$/u, '') : wanted;
  return exact.length ? exact : all.filter((name) => alike(nameKey(name), own) || nameKey(name).endsWith(`/${own}`) || bare(nameKey(name)).endsWith(`/${own}`));
}
/** A frame holds a photo and is as full on the left as on the right; a thing that was cut out is not. */
export function isFrame(picture: Picture): boolean {
  const { data, height, width } = picture;
  let painted = 0, differ = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const a = data[(y * width + x) * 4 + 3]!; painted += a; differ += Math.abs(a - data[(y * width + width - 1 - x) * 4 + 3]!) + Math.abs(a - data[((height - 1 - y) * width + x) * 4 + 3]!); }
  return painted > width * height * 255 * 0.7 && differ < painted * 0.04;
}
const hasClear = ({ data }: Picture): boolean => { let clear = 0; for (let at = 3; at < data.length; at += 4) if (data[at]! < 20) clear += 1; return clear > data.length / 4 * 0.04; };
/** Whether something stands on the line where a photo was cut: along it the picture jumps, which an even ground does not. */
function standsOnCut({ data, height, width }: Picture, isWide: boolean): boolean {
  const long = isWide ? height : width, jumps = (line: number): number => {
    const at = (n: number, channel: number): number => data[((isWide ? n * width + line : line * width + n)) * 4 + channel]!, step = Math.max(2, Math.round(long / 150));
    let count = 0;
    for (let n = 0; n + step < long; n += step) if ([0, 1, 2].some((channel) => Math.abs(at(n, channel) - at(n + step, channel)) > 40)) count += 1;
    return count;
  };
  return [1, (isWide ? width : height) - 2].some((line) => jumps(line) >= 1);
}
/** What is done and still worth a look: the frame cuts into the thing · nobody can tell whether it does · a photo much smaller than its frame · a thing cut out of its photo here. */
export type Caution = 'cut' | 'busy' | 'small' | 'loose' | 'pale' | 'restless';
/** Photos of which a part had to be cut off to fill their frame: true when the thing is known, false when its ground is too busy to tell. */
const cutInto = new WeakMap<Picture, boolean>();
/** Where the thing is, from one end of the photo to the other. */
function seenAlong(photo: Picture, isWide: boolean): readonly [number, number, boolean] {
  try {
    const all = things(photo).filter((one) => (one.right - one.left) * (one.bottom - one.top) > photo.width * photo.height * 0.01);
    // Many patches are a room or a table full of things: which of them is meant, nobody can tell from pixels.
    if (all.length === 1) return isWide ? [Math.min(...all.map(({ left }) => left)), Math.max(...all.map(({ right }) => right)), true] : [Math.min(...all.map(({ top }) => top)), Math.max(...all.map(({ bottom }) => bottom)), true];
  } catch { /* No even ground: what is restless is what is to be seen. */ }
  const long = isWide ? photo.width : photo.height, calm = new Calm(photo), bands = Array.from({ length: 60 }, (_, n) => calm.at(isWide ? { left: long * n / 60, right: long * (n + 1) / 60, top: 0, bottom: photo.height } : { left: 0, right: photo.width, top: long * n / 60, bottom: long * (n + 1) / 60 }).busy), sum = bands.reduce((all, one) => all + one, 0);
  let before = 0, from = 0, to = 60;
  for (const [n, one] of bands.entries()) { if (before < sum * 0.04) from = n; before += one; if (before < sum * 0.96) to = n + 2; }
  return [from / 60 * long, Math.min(60, to) / 60 * long, false];
}
/** The photo in the shape of its frame, with all of the thing in it: where the thing is too long for that, its even ground goes on beside it. */
export function filling(given: Picture, width: number, height: number): Picture {
  // Wherever it lay: `cut` counts from the canvas.
  const photo = { ...given, left: 0, top: 0 };
  const isWide = photo.width / photo.height > width / height, long = isWide ? photo.width : photo.height, side = Math.min(long, isWide ? photo.height * width / height : photo.width * height / width), [from, to, isKnown] = seenAlong(photo, isWide), air = (to - from) * 0.07;
  const strip = (one: Picture, start: number, size: number): Picture => resize(cut(one, isWide ? { left: Math.round(start), right: Math.round(start + size), top: 0, bottom: one.height } : { left: 0, right: one.width, top: Math.round(start), bottom: Math.round(start + size) }), { width, height, fit: 'stretch' });
  const startFor = (size: number): number => Math.min(long - size, Math.max(0, (from + to) / 2 - size / 2)), needs = Math.min(long, to - from + air * 2);
  // On a busy ground the restless part need not be the thing: every photo that loses a strip there has to be looked at, and each where something stands on the cut.
  const cutTo = (): Picture => {
    const made = strip(photo, startFor(side), side);
    if (long > side * 1.04 && isKnown && to - from > side * 1.04) cutInto.set(made, true);
    else if (long > side * 1.04 && (!isKnown || standsOnCut(made, isWide))) cutInto.set(made, false);
    return made;
  };
  if (needs <= side || to - from <= side * 0.98) return cutTo();
  const more = Math.ceil((needs / side - 1) * (isWide ? photo.height : photo.width) / 2);
  try { return strip({ ...widen(photo, isWide ? { top: more, bottom: more } : { left: more, right: more }), left: 0, top: 0 }, startFor(needs), needs); } catch { /* Its ground cannot go on. */ }
  return cutTo();
}
/** What can be seen of a layer: its own picture under its mask and inside the layer it is clipped to. */
function seenOf(layer: Layer): { readonly picture: Picture; readonly isHeld: boolean } {
  const own = layer.picture(), siblings = layer.parent ? layer.parent.layers : layer.doc.layers, base = layer.clipping ? siblings.slice(siblings.findIndex(({ record }) => record === layer.record) + 1).find(({ clipping }) => !clipping) : undefined;
  const holder = base && !base.inside && base.width > 0 && base.kind !== 'adjustment' ? base.picture() : null, mask = layer.hasMask && !layer.maskOff ? layer.maskPicture() : null;
  if (!mask && !holder?.data.length) return { picture: own, isHeld: false };
  const data = new Uint8ClampedArray(own.data);
  for (let y = 0; y < own.height; y += 1) for (let x = 0; x < own.width; x += 1) {
    const at = (y * own.width + x) * 4 + 3, left = x + own.left, top = y + own.top, inside = (one: Picture, channel: number): number => { const h = left - one.left, v = top - one.top; return h < 0 || v < 0 || h >= one.width || v >= one.height ? 0 : one.data[(v * one.width + h) * 4 + channel]! / 255; };
    data[at] = data[at]! * (mask ? inside({ ...mask, left: 0, top: 0 }, 0) : 1) * (holder?.data.length ? inside(holder, 3) : 1);
  }
  const box = { left: own.width, top: own.height, right: 0, bottom: 0 };
  for (let y = 0; y < own.height; y += 1) for (let x = 0; x < own.width; x += 1) if (data[(y * own.width + x) * 4 + 3]! > 20) { box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); }
  if (box.right <= box.left) throw new Error('nothing of it can be seen in the pattern');
  const seen = cut({ ...own, left: 0, top: 0, data }, box);
  return { picture: { ...seen, left: own.left + box.left, top: own.top + box.top }, isHeld: true };
}
/** A round frame, or one with a wave in it: whether the thing goes past it. */
function goesPast(made: Picture, frame: Picture): boolean | null {
  let open = 0, past = 0;
  for (let at = 3; at < frame.data.length; at += 4) if (frame.data[at]! < 100) open += 1;
  if (open < frame.data.length / 4 * 0.02) return false;
  try {
    const [only, ...more] = things(made);
    if (!only || more.length) return null;
    const { data, height, width } = only.picture;
    let own = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! > 128) { own += 1; if ((frame.data[((y + Math.round(only.top)) * frame.width + x + Math.round(only.left)) * 4 + 3] ?? 0) < 100) past += 1; }
    return past > own * 0.005;
  } catch { return null; }
}
/** How far a thing that stands free may reach beside the old one. */
export interface Free { readonly left: number; readonly right: number }
const MOST_WIDER = 1.6;
/** So much larger than it is, a photo looks soft. */
const MOST_ENLARGED = 2;
/** What a layer held, changed by a program and as large as before: it goes back where it lay, to the pixel. */
const laidBack = new WeakSet<Picture>();
export const layBack = (photo: Picture): Picture => { const own = { ...photo }; laidBack.add(own); return own; };
export const isLaidBack = (photo: Picture, width: number, height: number): boolean => laidBack.has(photo) && photo.width === width && photo.height === height;
/** The new photo as it goes into the place of the old one. */
export const photoFor = (layer: Layer, photo: Picture, tell: (caution: Caution) => void, free?: Free): Picture => (isLaidBack(photo, layer.width, layer.height) ? { ...photo, left: layer.left, top: layer.top } : laidInPlace(seenOf(layer), photo, tell, free));
/** `isHeld`: a mask or the layer it is clipped to gives the old picture its shape. */
export function laidInPlace({ isHeld, picture: old }: { readonly picture: Picture; readonly isHeld: boolean }, photo: Picture, tell: (caution: Caution) => void, free?: Free): Picture {
  const { height, left, top, width } = old;
  if (Math.min(width / photo.width, height / photo.height) > MOST_ENLARGED) tell('small');
  if (isFrame(old) || isHeld) {
    const made = filling(photo, width, height), isKnown = cutInto.get(made), isPast = goesPast(made, old);
    if (isKnown || isPast) tell('cut'); else if (isKnown === false || isPast === null) tell('busy');
    if (made.data.some((value, at) => at % 4 === 3 && value < 255 && old.data[at]! === 255) && !hasClear(photo)) throw new Error('its photo does not fill the frame');
    // A round frame, or one with round corners, stays round. Under a mask it does so by itself.
    if (!isHeld) for (let at = 3; at < made.data.length; at += 4) made.data[at] = made.data[at]! * old.data[at]! / 255;
    return { ...made, left, top };
  }
  let thing: Picture | null = hasClear(photo) ? cut(photo) : null;
  if (!thing) { thing = looseThing(photo); if (thing) tell('loose'); }
  if (!thing) throw new Error('its photo has a ground of its own, and here a thing without ground belongs: give a photo of it on nothing, or on plain white with room around it');
  // A wide shoe in the place of a tall bag would be a small one: it takes as much of the picture as the old thing did, where there is room beside it.
  const middle = left + width / 2, room = free ? Math.max(width, 2 * Math.min(middle - free.left, free.right - middle)) : width, even = Math.sqrt(width * height * thing.width / thing.height);
  const small = resize(thing, { width: Math.round(Math.max(width, Math.min(room, even, width * MOST_WIDER))), height, fit: 'inside' });
  // Things stand where the old one stood.
  return { ...small, left: Math.round(left + (width - small.width) / 2), top: top + height - small.height };
}
