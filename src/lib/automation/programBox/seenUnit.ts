/**
 * The unit of every place that is read off a picture or told in a sentence. The closed box (src/lib/automation/programBox/kit) and the app
 * around it both reckon here and nowhere else, so that a line and the sentence about it cannot mean other pixels.
 */

/**
 * How a place is counted. 3 or 4: on the photo as a writer of that front sees it, its longer side at most 640 or 1000, a smaller photo as it is.
 * 'own': in the picture's own pixels, as at the desk, where a ruler shows them.
 */
export type CountedAs = 3 | 4 | 'own';
interface Size { readonly width: number; readonly height: number }
interface Sides { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
type Place = Sides | readonly number[];

const EDGES = { 3: 640, 4: 1000 } as const;
/** The longer side of a whole photo as a writer of this front is shown it. */
export const seenEdge = (front: Exclude<CountedAs, 'own'>): number => EDGES[front];

/** How many pixels of the photo one of the unit is: never under 1, for a photo under the edge is its own unit. Own pixels need no size. */
export function unitOf(size: Size, counted: CountedAs): number;
export function unitOf(size: null, counted: 'own'): number;
export function unitOf(size: Size | null, counted: CountedAs): number { return counted === 'own' ? 1 : Math.max(1, Math.max(size!.width, size!.height) / EDGES[counted]); }

const isList = (place: Place): place is readonly number[] => Array.isArray(place);
const listOf = (place: Place): readonly number[] => (isList(place) ? place : [place.left, place.top, place.right, place.bottom]);

/** A box, a point or the points of an outline as x, y, x, y, in the photo's own pixels: whole numbers, and none outside of the photo. */
export function fromSeen(place: readonly number[], size: Size, counted: CountedAs): number[] {
  const by = unitOf(size, counted);
  return place.map((one, n) => Math.round(Math.min(n % 2 ? size.height : size.width, Math.max(0, one * by))));
}

/** The way back, for lengths too, and not rounded: a sentence rounds to the nearest, a box that has to hold a thing rounds outward. */
export function toSeen(place: Place, size: Size, counted: CountedAs): number[];
export function toSeen(place: Place, size: null, counted: 'own'): number[];
export function toSeen(place: Place, size: Size | null, counted: CountedAs): number[] {
  const by = unitOf(size!, counted);
  return listOf(place).map((one) => one / by);
}

/** A place as a sentence names it: "[left, top, right, bottom]", or "[x, y]" of a point. */
export function toldPlace(place: Place, size: Size, counted: CountedAs): string;
export function toldPlace(place: Place, size: null, counted: 'own'): string;
export function toldPlace(place: Place, size: Size | null, counted: CountedAs): string { return `[${toSeen(place, size!, counted).map((one) => Math.round(one)).join(', ')}]`; }
