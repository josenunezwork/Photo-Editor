/**
 * The picture commands as a program has them: places in a picture count from its own upper left corner, also when it was cut
 * out of another. What it remembers of the canvas (`left`, `top`) only says where doc.add puts it. Inside the kit they are places on the canvas.
 */
import { colorsIn } from './colorsIn';
import { fixLight as fixLightOf } from './fixLight';
import { gridOf as gridIn, type Cell, type Grid } from './gridOf';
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
const GRID = 'gridOf(photo, seen(photo, [upper left, upper right, lower right, lower left]), {columns, rows})';
/** The four corners, from the upper left with the clock, however they were given. */
function cornersOf(place: PlaceIn): Outline {
  const all: Outline = isList(place) && isOutline(place) ? place : (({ bottom, left, right, top }) => [[left, top], [right, top], [right, bottom], [left, bottom]] as const)(boxOf(place));
  if (all.length !== 4 || !all.flat().every(Number.isFinite)) return all;
  const x = all.reduce((sum, one) => sum + one[0] / 4, 0), y = all.reduce((sum, one) => sum + one[1] / 4, 0), round = [...all].sort((one, other) => Math.atan2(one[1] - y, one[0] - x) - Math.atan2(other[1] - y, other[0] - x)), first = round.reduce((best, one, n) => (one[0] + one[1] < round[best]![0] + round[best]![1] ? n : best), 0);
  return [...round.slice(first), ...round.slice(0, first)];
}
const MOST_CELLS = 400;
/** Cells and spots are places in the count of this picture. */
export function gridOf(photo: Picture, place: PlaceIn, { columns, rows }: { readonly columns?: number; readonly rows?: number } = {}): Omit<Grid, 'same'> & { same(spot: PlaceIn): Cell[] } {
  const corners = place === undefined || place === null ? [] : cornersOf(place), isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1;
  if (corners.length !== 4 || !corners.flat().every(Number.isFinite)) throw new Error(`${GRID} takes the four outer corners of all of them together, read off the small picture.`);
  if (!isCount(columns) || !isCount(rows) || columns * rows < 2 || columns * rows > MOST_CELLS) throw new Error(`${GRID}: count how many there are across and down, 2 to ${MOST_CELLS.toString()} in all.`);
  const grid = gridIn(atZero(photo), corners, columns, rows);
  return { cells: grid.cells, same: (spot) => grid.same(cornersOf(spot)), cut: (cells, how) => { const thing = grid.cut(cells, how); return { ...thing, left: thing.left + photo.left, top: thing.top + photo.top, foot: thing.foot + photo.top }; } };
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
/** `white`: a box or `seen`, in the count of this picture. */
export function fixLight(photo: Picture, how: { readonly by?: number; readonly white?: PlaceIn } = {}): Picture {
  const { white, ...rest } = how, made = fixLightOf(atZero(photo), white === undefined || white === null ? rest : { ...rest, white: boxOf(white) });
  return { ...made, left: photo.left, top: photo.top };
}
