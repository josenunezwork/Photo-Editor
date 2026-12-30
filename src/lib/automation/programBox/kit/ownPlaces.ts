/**
 * The picture commands as a program has them: places in a picture count from its own upper left corner, also when it was cut
 * out of another. What it remembers of the canvas (`left`, `top`) only says where doc.add puts it. Inside the kit they are places on the canvas.
 */
import { inset as insetOnCanvas, type Inset } from './layout';
import { areas as areasOnCanvas, change as changeOnCanvas, checkedPicture, cut as cutOnCanvas, measure as measureOnCanvas, type Area, type Box, type Measured, type Picture } from './pictures';
import { arrange as arrangeOnCanvas, evenThings, type Thing } from './things';

const atZero = (picture: Picture): Picture => ({ ...checkedPicture(picture), left: 0, top: 0 });

/** `seen` gives a place as four numbers, `areas` and `measure` as a box: both are taken. */
export type PlaceIn = Box | readonly [left: number, top: number, right: number, bottom: number];
const isNumbers = (place: PlaceIn): place is Extract<PlaceIn, readonly unknown[]> => Array.isArray(place);
const boxOf = (place: PlaceIn): Box => (isNumbers(place) ? { left: place[0], top: place[1], right: place[2], bottom: place[3] } : place);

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
export const measure = (picture: Picture): Measured => measureOnCanvas(atZero(picture));
/** The things of a part that was cut out know where they lie on the canvas, too, once each is a picture alone. */
function withPlace(thing: Thing, { left, top }: Picture): Thing {
  const own = { ...thing, parts: thing.parts.map((part) => withPlace(part, { left, top } as Picture)) } as unknown as Thing;
  return Object.defineProperty(own, 'picture', { enumerable: false, get: () => { const alone = thing.picture; return { ...alone, left: alone.left + left, top: alone.top + top }; } });
}
export function things(picture: Picture): Thing[] {
  const all = evenThings(atZero(picture));
  return picture.left || picture.top ? all.map((thing) => withPlace(thing, picture)) : all;
}
export const arrange = (picture: Picture, order: readonly Thing[]): Picture => ({ ...arrangeOnCanvas(atZero(picture), order), left: picture.left, top: picture.top });
export const inset = (picture: Picture, place: PlaceIn, how?: Inset): Picture => ({ ...insetOnCanvas(atZero(picture), cut, boxOf(place), how), left: picture.left, top: picture.top });
