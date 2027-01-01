/** Another photo in the place of the old one: a frame is filled and stays a frame, and a thing without ground stands where the old one stood. */
import { nameKey } from '@/lib/automation/programBox/fileNames';

import { widen } from './ground';
import type { Layer } from './kit';
import { Calm } from './lettering/place';
import { looseThing } from './looseThing';
import { blankPicture, cut, resize, type Picture } from './pictures';
import type { Named } from './setting';
import { things, type Thing } from './things';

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

/**
 * What was found in a photo, kept with its pixels: the same photo comes again in the next row and in the next size, and looking for the thing
 * in it takes longer than all the rest of a row. `sum` is of all its pixels: a program may paint on in its picture, and then it is another photo.
 */
interface Seen { readonly sum: number; readonly width: number; things?: readonly Thing[] | null; readonly along: Map<boolean, readonly [number, number, boolean]>; /** By the size of the place. Nobody writes into these. */ readonly fitted: Map<string, Picture> }
const seenIn = new WeakMap<Uint8ClampedArray, Seen>();
/** Pixels that are summed at most, evenly over the photo: one of twelve million takes as long as one of a million. */
const MOST_SUMMED = 1 << 20;
function seenOfPhoto({ data, width }: Picture): Seen {
  const words = data.byteOffset % 4 === 0 ? new Uint32Array(data.buffer, data.byteOffset, data.length >> 2) : data, known = seenIn.get(data), step = Math.max(1, Math.floor(words.length / MOST_SUMMED));
  let sum = data.length;
  for (let at = 0; at < words.length; at += step) sum = (Math.imul(sum, 31) + words[at]!) | 0;
  if (known?.sum === sum && known.width === width) return known;
  const fresh: Seen = { sum, width, along: new Map(), fitted: new Map() };
  seenIn.set(data, fresh);
  return fresh;
}
/** Null: it has no even ground, so nothing in it can be told from it. */
function thingsOf(seen: Seen, photo: Picture): readonly Thing[] | null {
  if (seen.things === undefined) try { seen.things = things(photo); } catch { seen.things = null; }
  return seen.things;
}
/** A picture that fills a place, and where the pixels of its photo lie in it. */
const fittedFrom = new WeakMap<Picture, { readonly seen: Seen; readonly photo: Picture; readonly at: (x: number, y: number) => readonly [number, number] }>();

/** A step of a color that is one shade and no noise of a saved photo; and so many pixels of a line that show it. */
const SHADE = 3, IN_SHADE = 0.01;
/** The thing with the shadow it throws on a ground of one flat color, line by line until the ground is bare again: a frame that ends in between cuts the shadow off in a straight line. A ground that is not flat shows no such end, and the thing alone counts. */
function withShade({ data, height, width }: Picture, isWide: boolean, [from, to]: readonly [number, number]): readonly [number, number] {
  const rim: number[] = [];
  for (let x = 0; x < width; x += 1) rim.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y += 1) rim.push(y * width, y * width + width - 1);
  const ground = [0, 1, 2].map((c) => rim.map((p) => data[p * 4 + c]!).sort((a, b) => a - b)[rim.length >> 1]!), isOther = (p: number): boolean => ground.some((value, c) => Math.abs(data[p * 4 + c]! - value) >= SHADE);
  if (rim.filter(isOther).length > rim.length * IN_SHADE) return [from, to];
  const long = isWide ? width : height, across = isWide ? height : width, hasShade = (line: number): boolean => { let count = 0; for (let n = 0; n < across; n += 1) if (isOther(isWide ? n * width + line : line * width + n)) count += 1; return count > across * IN_SHADE; };
  let first = Math.max(0, Math.floor(from)), last = Math.min(long - 1, Math.ceil(to));
  while (first > 0 && hasShade(first - 1)) first -= 1;
  while (last < long - 1 && hasShade(last + 1)) last += 1;
  return [Math.min(from, first), Math.max(to, last + 1)];
}
/** Where the thing is, from one end of the photo to the other. */
function seenAlong(photo: Picture, isWide: boolean, seen: Seen): readonly [number, number, boolean] {
  const kept = seen.along.get(isWide);
  if (kept) return kept;
  const all = (thingsOf(seen, photo) ?? []).filter((one) => (one.right - one.left) * (one.bottom - one.top) > photo.width * photo.height * 0.01), long = isWide ? photo.width : photo.height;
  // Many patches are a room or a table full of things: which of them is meant, nobody can tell from pixels. Without an even ground, what is restless is what is to be seen.
  let found: readonly [number, number, boolean];
  if (all.length === 1) found = [...withShade(photo, isWide, isWide ? [all[0]!.left, all[0]!.right] : [all[0]!.top, all[0]!.bottom]), true];
  else {
    const calm = new Calm(photo), bands = Array.from({ length: 60 }, (_, n) => calm.at(isWide ? { left: long * n / 60, right: long * (n + 1) / 60, top: 0, bottom: photo.height } : { left: 0, right: photo.width, top: long * n / 60, bottom: long * (n + 1) / 60 }).busy), sum = bands.reduce((every, one) => every + one, 0);
    let before = 0, from = 0, to = 60;
    for (const [n, one] of bands.entries()) { if (before < sum * 0.04) from = n; before += one; if (before < sum * 0.96) to = n + 2; }
    found = [from / 60 * long, Math.min(60, to) / 60 * long, false];
  }
  seen.along.set(isWide, found);
  return found;
}
/** Room that the shadow of a thing keeps from the edge of a place in whose middle it stands, and the thing itself. */
const CLEAR = 0.03, CALM = 0.08;
/** So much of the width and height of its place a thing may take: each is as large as that lets it, so that a tray is no smaller beside a mug. */
const MOST = { wide: 0.8, high: 0.82 };
/** The thing in the middle of the place, as large as its margin lets it; its even ground goes on where the photo ends. Null where there is no one whole thing on an even ground. */
function inMiddle(photo: Picture, width: number, height: number, seen: Seen): Picture | null {
  const all = (thingsOf(seen, photo) ?? []).filter((one) => (one.right - one.left) * (one.bottom - one.top) > photo.width * photo.height * 0.01), [only] = all;
  if (!only || all.length > 1 || only.left < 2 || only.top < 2 || only.right > photo.width - 2 || only.bottom > photo.height - 2) return null;
  const [left, right] = withShade(photo, true, [only.left, only.right]), [top, bottom] = withShade(photo, false, [only.top, only.bottom]), across = only.right - only.left, tall = only.bottom - only.top, most = 1 - CLEAR - CALM, by = Math.min(width * MOST.wide / across, height * MOST.high / tall, width * (1 - CLEAR * 2) / (right - left), height * (1 - CLEAR * 2) / (bottom - top), width * most / Math.max(only.right - left, right - only.left), height * most / Math.max(only.bottom - top, bottom - only.top));
  /** From where the place begins in the photo: the thing in its middle, and all of its shadow inside. */
  const from = (size: number, middle: number, first: number, last: number): number => Math.round(Math.max(last - size * (1 - CLEAR), Math.min(first - size * CLEAR, middle - size / 2)));
  const w = width / by, h = height / by, x = from(w, (only.left + only.right) / 2, left, right), y = from(h, (only.top + only.bottom) / 2, top, bottom), over = { left: Math.max(0, -x), top: Math.max(0, -y), right: Math.max(0, Math.ceil(x + w) - photo.width), bottom: Math.max(0, Math.ceil(y + h) - photo.height) };
  try {
    const whole = Object.values(over).some((more) => more > 0) ? { ...widen(photo, over), left: 0, top: 0 } : photo, at = { left: x + over.left, top: y + over.top };
    return resize(cut(whole, { ...at, right: at.left + Math.round(w), bottom: at.top + Math.round(h) }), { width, height, fit: 'stretch' });
  } catch { return null; }
}
/** The photo in the shape of its frame, with all of the thing in it: where the thing is too long for that, its even ground goes on beside it. The same photo in the same shape is the same picture again: nobody writes into it. */
export function filling(given: Picture, width: number, height: number, isMiddle = false): Picture {
  // Wherever it lay: `cut` counts from the canvas.
  const photo = { ...given, left: 0, top: 0 }, seen = seenOfPhoto(photo), shape = `${width.toString()}x${height.toString()}`, kept = seen.fitted.get(shape);
  if (isMiddle) {
    const made = seen.fitted.get(`middle ${shape}`) ?? inMiddle(photo, width, height, seen);
    if (made) { seen.fitted.set(`middle ${shape}`, made); return made; }
  }
  if (kept) return kept;
  const isWide = photo.width / photo.height > width / height, long = isWide ? photo.width : photo.height, side = Math.min(long, isWide ? photo.height * width / height : photo.width * height / width), [from, to, isKnown] = seenAlong(photo, isWide, seen), air = (to - from) * 0.07;
  /** `over`: how far `one` goes on past the photo before its first row or column. */
  const strip = (one: Picture, start: number, size: number, over = 0): Picture => {
    const box = isWide ? { left: Math.round(start), right: Math.round(start + size), top: 0, bottom: one.height } : { left: 0, right: one.width, top: Math.round(start), bottom: Math.round(start + size) }, made = resize(cut(one, box), { width, height, fit: 'stretch' });
    fittedFrom.set(made, { seen, photo, at: (x, y) => [(x + (isWide ? 0 : over) - box.left) * width / (box.right - box.left), (y + (isWide ? over : 0) - box.top) * height / (box.bottom - box.top)] });
    seen.fitted.set(shape, made);
    return made;
  };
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
  try { return strip({ ...widen(photo, isWide ? { top: more, bottom: more } : { left: more, right: more }), left: 0, top: 0 }, startFor(needs), needs, more); } catch { /* Its ground cannot go on. */ }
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
/** A round frame, or one with a wave in it: whether the thing goes past it. Null: nobody can tell. The thing is the one that was found in the photo, laid where the photo fills the frame. */
function goesPast(made: Picture, frame: Picture): boolean | null {
  let open = 0, past = 0, own = 0;
  for (let at = 3; at < frame.data.length; at += 4) if (frame.data[at]! < 100) open += 1;
  if (open < frame.data.length / 4 * 0.02) return false;
  const from = fittedFrom.get(made), all = from ? thingsOf(from.seen, from.photo) : null;
  if (!from || !all) return null;
  // What the frame leaves of the photo: a thing beside it is none of its things.
  const [only, ...more] = all.filter(({ bottom, left, right, top }) => { const [x0, y0] = from.at(left, top), [x1, y1] = from.at(right, bottom); return Math.min(x1, frame.width) - Math.max(x0, 0) >= 1 && Math.min(y1, frame.height) - Math.max(y0, 0) >= 1; });
  if (!only || more.length) return null;
  const { data, height, width } = only.picture;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! > 128) {
    const [u, v] = from.at(x + Math.round(only.left), y + Math.round(only.top)), column = Math.floor(u), row = Math.floor(v);
    if (column < 0 || row < 0 || column >= frame.width || row >= frame.height) continue;
    own += 1;
    if (frame.data[(row * frame.width + column) * 4 + 3]! < 100) past += 1;
  }
  return past > own * 0.005;
}
/** Air round a thing without ground in a frame, as a share of the frame; and from this share on a side of its photo is one that cut it off. */
const AIR = 0.07, AIR_MIDDLE = 0.14, ON_END = 0.02;
/** A thing without ground in a frame: all of it with its shadow, and what the frame is laid on shows round it. A side at which its photo ended lies on that side of the frame. */
function standingIn(photo: Picture, width: number, height: number, air: number): Picture {
  const ink = cut({ ...photo, left: 0, top: 0 }), solid = (x: number, y: number): boolean => photo.data[(y * photo.width + x) * 4 + 3]! > 200, ends = (across: number, at: (n: number) => boolean): boolean => { let count = 0; for (let n = 0; n < across; n += 1) if (at(n)) count += 1; return count > across * ON_END; };
  const isLeft = ends(photo.height, (n) => solid(0, n)), isRight = ends(photo.height, (n) => solid(photo.width - 1, n)), isTop = ends(photo.width, (n) => solid(n, 0)), isBottom = ends(photo.width, (n) => solid(n, photo.height - 1));
  const small = resize(ink, { width: Math.round(width * (1 - air * (Number(!isLeft) + Number(!isRight)))), height: Math.round(height * (1 - air * (Number(!isTop) + Number(!isBottom)))), fit: 'inside' }), made = blankPicture(width, height);
  const left = isLeft ? 0 : isRight ? width - small.width : Math.round((width - small.width) / 2), top = isTop && !isBottom ? 0 : isBottom ? height - small.height : Math.round((height - small.height) / 2);
  for (let y = 0; y < small.height; y += 1) made.data.set(small.data.subarray(y * small.width * 4, (y + 1) * small.width * 4), ((y + top) * width + left) * 4);
  return made;
}
/** Solid pixels that a round frame, or a mask, leaves out. */
const isOutside = (made: Picture, frame: Picture): boolean => { let own = 0, past = 0; for (let at = 3; at < made.data.length; at += 4) if (made.data[at]! > 200) { own += 1; if (frame.data[at]! < 100) past += 1; } return past > own * 0.005; };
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
export const photoFor = (layer: Layer, photo: Picture, tell: (caution: Caution) => void, free?: Free, isMiddle = false): Picture => (isLaidBack(photo, layer.width, layer.height) ? { ...photo, left: layer.left, top: layer.top } : laidInPlace(seenOf(layer), photo, tell, free, isMiddle));
/** `isHeld`: a mask or the layer it is clipped to gives the old picture its shape. `isMiddle`: the thing stands in the middle of its place, and not on the foot of the old one. */
export function laidInPlace({ isHeld, picture: old }: { readonly picture: Picture; readonly isHeld: boolean }, photo: Named, tell: (caution: Caution) => void, free?: Free, isMiddle = false): Named {
  const { height, left, top, width } = old;
  if (Math.min(width / photo.width, height / photo.height) > MOST_ENLARGED) tell('small');
  if (isFrame(old) || isHeld) {
    if (hasClear(photo)) {
      const made = standingIn(photo, width, height, isMiddle ? AIR_MIDDLE : AIR);
      if (isOutside(made, old)) tell('cut');
      if (!isHeld) for (let at = 3; at < made.data.length; at += 4) made.data[at] = made.data[at]! * old.data[at]! / 255;
      return { ...made, left, top };
    }
    const filled = filling(photo, width, height, isMiddle), isKnown = cutInto.get(filled), isPast = goesPast(filled, old);
    if (isKnown || isPast) tell('cut'); else if (isKnown === false || isPast === null) tell('busy');
    if (filled.data.some((value, at) => at % 4 === 3 && value < 255 && old.data[at]! === 255)) throw new Error('its photo does not fill the frame');
    // A round frame, or one with round corners, stays round. Under a mask it does so by itself. What fills the frame is kept for the next row, so the round one is a picture of its own.
    const made = isHeld ? filled : { ...filled, data: filled.data.slice() };
    if (!isHeld) for (let at = 3; at < made.data.length; at += 4) made.data[at] = made.data[at]! * old.data[at]! / 255;
    return { ...made, left, top };
  }
  const seen = seenOfPhoto(photo), { cutOff } = photo, isCut = (cutOff !== undefined && cutOff.length < 4) || hasClear(photo), loose = seen.fitted.get('thing') ?? (isCut ? cut(photo) : looseThing(photo));
  if (!loose) throw new Error('its photo has a ground of its own, and here a thing without ground belongs: give a photo of it on nothing, or on plain white with room around it');
  seen.fitted.set('thing', loose);
  if (!isCut) tell('loose');
  // A wide shoe in the place of a tall bag would be a small one: it takes as much of the picture as the old thing did, where there is room beside it.
  const middle = left + width / 2, room = free ? Math.max(width, 2 * Math.min(middle - free.left, free.right - middle)) : width, even = Math.sqrt(width * height * loose.width / loose.height);
  const wide = Math.round(Math.max(width, Math.min(room, even, width * MOST_WIDER))), size = `thing ${wide.toString()}x${height.toString()}`, small = seen.fitted.get(size) ?? resize(loose, { width: wide, height, fit: 'inside' });
  seen.fitted.set(size, small);
  // Things stand where the old one stood.
  return { ...small, ...(cutOff && { cutOff }), left: Math.round(left + (width - small.width) / 2), top: top + (isMiddle ? Math.round((height - small.height) / 2) : height - small.height) };
}
