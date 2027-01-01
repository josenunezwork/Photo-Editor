/**
 * The picture commands as a program has them: places in a picture count from its own upper left corner, also when it was cut
 * out of another. What it remembers of the canvas (`left`, `top`) only says where doc.add puts it. Inside the kit they are places on the canvas.
 */
import { colorsIn } from './colorsIn';
import { inFull, mendedLight, LIGHT_ENOUGH, type LightWord } from './fixLight';
import { inset as insetOnCanvas, type Inset } from './layout';
import { areas as areasOnCanvas, change as changeOnCanvas, checkedPicture, cut as cutOnCanvas, measure as measureOnCanvas, type Area, type Box, type Measured, type Picture } from './pictures';
import { partOf as partIn, type Part } from './partOf';
import { arrange as arrangeOnCanvas, evenThings, withAsked, type Thing } from './things';
import { traced } from './traced';

const atZero = (picture: Picture): Picture => ({ ...checkedPicture(picture), left: 0, top: 0 });

type Outline = readonly (readonly [x: number, y: number])[];
/** `seen` gives a place as four numbers or as an outline, `areas` and `measure` as a box: all are taken, an outline as the box around it. */
export type PlaceIn = Box | readonly [left: number, top: number, right: number, bottom: number] | Outline;
const isList = (place: PlaceIn): place is Extract<PlaceIn, readonly unknown[]> => Array.isArray(place);
const isOutline = (place: Extract<PlaceIn, readonly unknown[]>): place is Outline => Array.isArray(place[0]);
function boxOf(place: PlaceIn): Box {
  if (!isList(place)) return place;
  if (!isOutline(place)) return { left: place[0], top: place[1], right: place[2], bottom: place[3] };
  const xs = place.map(([x]) => x), ys = place.map(([, y]) => y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export function cut(picture: Picture, place?: PlaceIn, how?: { round?: 'inside' | 'around' }): Picture {
  const own = atZero(picture), { height, width } = own;
  if (place === undefined || place === null) { const out = cutOnCanvas(own, undefined, how); return { ...out, left: out.left + picture.left, top: out.top + picture.top }; }
  const box = boxOf(place);
  if (![box.left, box.top, box.right, box.bottom].every(Number.isFinite)) throw new Error('cut needs { left, top, right, bottom }, four numbers.');
  if (box.right <= 0 || box.bottom <= 0 || box.left >= width || box.top >= height) throw new Error(`This box lies outside the picture, so nothing would be in it. The picture is ${width.toString()} by ${height.toString()}, and places count from its own upper left corner.`);
  const out = cutOnCanvas(own, box, how);
  return { ...out, left: out.left + picture.left, top: out.top + picture.top };
}
export const change = (picture: Picture, paint: Parameters<typeof changeOnCanvas>[1]): Picture => ({ ...changeOnCanvas(atZero(picture), paint), left: picture.left, top: picture.top });
export const areas = (picture: Picture, isPart: Parameters<typeof areasOnCanvas>[1], how?: { min?: number }): Area[] => areasOnCanvas(atZero(picture), isPart, how);
/** Of a place in it: the box is told in the count of the whole picture. */
export function measure(picture: Picture, place?: PlaceIn): Measured & ReturnType<typeof colorsIn> {
  const from = place === undefined || place === null ? null : boxOf(place), some = from ? atZero(cut(picture, from)) : atZero(picture), found = measureOnCanvas(some);
  if (from && found.box) { const x = Math.max(0, Math.round(from.left)), y = Math.max(0, Math.round(from.top)), { bottom, left, right, top } = found.box; return { ...found, box: { left: left + x, top: top + y, right: right + x, bottom: bottom + y }, ...colorsIn(some) }; }
  return { ...found, ...colorsIn(some) };
}
const isFourCorners = (place: Outline): boolean => place.length === 4 && [0, 1].every((c) => new Set(place.map((point) => point[c])).size === 2);
/** `place`: a box, an outline, or what cutOut or traced gave, which already lies where it lies on the canvas. */
export function partOf(photo: Picture, place: PlaceIn | Picture | null | undefined, color: string): Part {
  if (typeof color !== 'string') throw new Error("partOf(photo, place, '#e2702a') takes a photo, a place on it and the color of the part. For the whole photo as the place write null.");
  if (place === undefined || place === null) return partIn(photo, null, color);
  if ('data' in place) return partIn(photo, place, color);
  // Four corners of a box are that box; another outline says what lies outside of it.
  if (isList(place) && isOutline(place) && !isFourCorners(place)) return partIn(photo, traced(photo, 'the place', place), color);
  const { bottom, left, right, top } = boxOf(place);
  if (![left, top, right, bottom].every(Number.isFinite)) throw new Error('partOf(photo, place, color): the place is a box, seen(photo, [left, top, right, bottom]), or what cutOut or traced gave of this photo.');
  return partIn(photo, { left: left + photo.left, top: top + photo.top, right: right + photo.left, bottom: bottom + photo.top }, color);
}
/** The things of a part that was cut out know where they lie on the canvas, too, once each is a picture alone. */
function withPlace(thing: Thing, { left, top }: Picture): Thing {
  return withAsked({ ...thing, parts: thing.parts.map((part) => withPlace(part, { left, top } as Picture)) }, () => { const alone = thing.picture; return { ...alone, left: alone.left + left, top: alone.top + top }; });
}
export function things(picture: Picture): Thing[] {
  const all = evenThings(atZero(picture));
  return picture.left || picture.top ? all.map((thing) => withPlace(thing, picture)) : all;
}
export const arrange = (picture: Picture, order: readonly Thing[]): Picture => ({ ...arrangeOnCanvas(atZero(picture), order), left: picture.left, top: picture.top });
export const inset = (picture: Picture, place: PlaceIn, how?: Inset): Picture => ({ ...insetOnCanvas(atZero(picture), cut, boxOf(place), how), left: picture.left, top: picture.top });
const LIGHT_SAYS: Readonly<Record<Exclude<LightWord, 'enough'>, string>> = {
  meant: 'this photo is dark and looks as if it was meant so, so it stayed as it was. {by: 0.5} makes it lighter all the same.',
  'still dark': 'this photo is lighter now, but still dark. More light would only bring out the grain. A new photo in better light is the way.',
  'held back': 'this photo is a little lighter now, but still dark, for it may have been meant so. {by: #BY} makes it lighter.',
  'gray ground': 'nobody can see whether the ground of this photo is gray or white. If it is gray, the photo may have been right as it was. If it is pale, {by: #BY} makes all of it lighter. If it is white, name a place of it as white: {white: [left, top, right, bottom]}.',
  'pale ground': 'the ground of this photo was gray and is pale now. If it is gray in truth, take the photo as it was.',
  'other white': 'something that was nearly gray has a color now. Look at it: if that thing has this color in truth, all is well. If not, what was named as white may have a color of its own, like cream, wood or a painted wall: then name something that is white in truth, like paper or a label.',
  'made white': 'the white place was the lightest in a dark photo, so the whole photo got lighter with it. {by: 0, white: place} takes only the tint out.',
  gray: 'the place that was to be white has lost its tint, but it is still gray. {by: 0.5} makes the whole photo lighter. A plain ground gets white with newGround(photo, things, \'#ffffff\').',
};
/** `white`: a box or `seen`, in the count of this picture, or a thing that was cut out of it. `warn` says what its writer has to look at. */
export function fixLight(photo: Picture, how: { readonly by?: number; readonly white?: PlaceIn | Picture; readonly warmer?: number } = {}, warn: (words: string) => void = () => undefined): Picture {
  const { white, ...rest } = how, isThing = !!white && 'data' in white, box = !white || isThing ? null : boxOf(white), { made, word, also, ...more } = mendedLight(atZero(photo), isThing || box ? { ...rest, white: isThing ? white : box! } : rest);
  if (word === 'enough') throw new Error(LIGHT_ENOUGH);
  for (const one of [word, also]) if (one && one !== 'enough') warn(inFull(LIGHT_SAYS[one], more));
  return { ...made, left: photo.left, top: photo.top };
}
