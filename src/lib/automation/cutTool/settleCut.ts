/** The last step of a cut: where it and the colors of its ground do not say the same, it is mended, or somebody looks once, or it says so. */
import { cut, scaled } from '@/lib/automation/askChain/picture';
import type { Pixels, Size } from '@/lib/automation/askChain/types';

import { lookAtPlaces, lookAtWhole, placesOf, type CutEye, type Place } from './cutEye';
import type { Finish, Finisher, Kept } from './cutOut';
import { READ_EDGE, withRimShared } from './cutReport';
import { mendCut } from './mendCut';
import { isLineShared } from './rimCheck';
import { spotsOf } from './spots';

/** The long side of the copy in which the spots are looked for. */
const COPY = 1000;
/** The eye alone opens nothing: it took the gloss on a sheet of steel for a hole, and a bright line in a ring. The rim of a hole has a step of at least this, in Lab; else it stays unclear. */
const RIM = 22;
/** What a fault that the eye names weighs. */
const SAID = 0.2;
/** Of 255: what is covered less is see-through. */
const SOLID = 230;
/** So begins what the look at the whole cut found. */
export const CLOSE_LOOK = 'A close look at it says:';

/** `others` are cuts of the same thing by another finder. */
export async function settled(made: Kept, how: Finish, others: readonly Kept[], eye: CutEye | null, finish: Finisher, signal: AbortSignal): Promise<Kept> {
  const { area } = how.one, part = cut(how.photo, area), small = scaled(part, COPY), before = coverOf(made, area, part), spots = spotsOf(small, shrunk(before, part, small)), fill = spots.all.filter(({ kind }) => kind === 'bite').map(({ cells }) => cells);
  const filled = fill.length ? mendCut(part, before, small, { fill, open: [] }) : before, places = placesOf(spots);
  // A cut that somebody has to look at in any case is not worth a look of its own; where only its rim speaks against it, another finder may tell.
  const isRimAlone = (one: Kept): boolean => withRimShared(one.report, how.thing).use === 'yes', isWorthIt = eye !== null && (made.use === 'yes' || (others.length > 0 && isRimAlone(made)));
  // Its holes are asked about all the same: whoever looks at its outline later cannot open them.
  const isAsked = eye !== null && made.use !== 'no';
  const isGround = isAsked && places.length > 0 ? [...await lookAtPlaces(small, shrunk(filled, part, small), how.thing, places, eye, signal)] : [], isHole = ({ step }: Place, n: number): boolean => isGround[n] === true && step >= RIM;
  const isUnclear = (one: Place, n: number): boolean => isGround[n] !== false && !isHole(one, n), doubtful = isAsked ? places.flatMap((one, n) => (isUnclear(one, n) ? [n] : [])) : [];
  if (doubtful.length > 0 && eye) {
    const said = await lookAtPlaces(small, shrunk(filled, part, small), how.thing, doubtful.map((n) => places[n]!), eye, signal, true);
    doubtful.forEach((n, i) => { if (said[i] === false) isGround[n] = false; });
  }
  const open = places.filter(isHole).map(({ cells }) => cells), unclear = places.filter(isUnclear).length;
  let last = made, again = made, cover = filled;
  if (fill.length || places.length) {
    // What is print or a label is as solid as its thing: the finder sees white letters half as ground.
    const pale = shrunk(filled, part, small), solid = places.flatMap(({ cells }, n) => (isGround[n] === false ? [goingOn(cells, pale, small)] : [])).filter((cells) => cells.some((p) => pale[p]! < SOLID));
    if (open.length || solid.length) cover = mendCut(part, filled, small, { fill: solid, open });
    again = finish({ ...how, cover, unclear }) ?? made;
    // What spoke against it before still does: a filled bite does not prove that there was no other.
    last = made.use === 'yes' ? again : { ...again, use: made.use, say: [...made.say, ...again.say.filter((one) => !made.say.includes(one))] };
  }
  if (!isWorthIt || !isRimAlone(again)) return last;
  if (last.use !== 'yes') {
    const read = scaled(part, READ_EDGE), isShared = (over: Uint8Array): boolean => { const line = shrunk(over, part, read); return others.every((one) => isLineShared(read, line, shrunk(coverOf(one, area, part), part, read))); };
    // Where a bite was filled, the line that had it counts too.
    if (!others.length || !isShared(cover) || (fill.length > 0 && !isShared(before))) return last;
    last = { ...again, ...withRimShared(again.report, how.thing) };
  }
  const wrong = await lookAtWhole(small, shrunk(cover, part, small), how.thing, eye, signal);
  return wrong ? { ...last, use: 'look', say: [...last.say, `${CLOSE_LOOK} ${wrong}`], report: { ...last.report, doubt: last.report.doubt + SAID } } : last;
}

/** A place with all that is not solid and runs on from it; the place alone where that would lead out of the thing. */
function goingOn(cells: readonly number[], cover: Uint8Array, { height, width }: Size): readonly number[] {
  const all = new Set(cells);
  for (const p of all) {
    const x = p % width;
    if (x === 0 || x === width - 1 || p < width || p >= width * (height - 1)) return cells;
    for (const q of [p - 1, p + 1, p - width, p + width]) if (cover[q]! < SOLID) all.add(q);
  }
  return [...all];
}

/** What the cut covers, in the part it was found in. */
function coverOf({ left, pixels, top }: Kept, area: Finish['asked'], { height, width }: Size): Uint8Array {
  const out = new Uint8Array(width * height);
  // One by another finder can lie partly outside of this part.
  for (let y = Math.max(0, area.top - top), end = Math.min(pixels.height, area.top + height - top); y < end; y += 1) for (let x = Math.max(0, area.left - left), stop = Math.min(pixels.width, area.left + width - left); x < stop; x += 1) out[(y + top - area.top) * width + x + left - area.left] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  return out;
}
function shrunk(cover: Uint8Array, from: Size, to: Size): Uint8Array {
  if (from.width === to.width) return cover;
  const gray: Pixels = { width: from.width, height: from.height, data: new Uint8ClampedArray(cover.length * 4) };
  cover.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
  const { data } = scaled(gray, Math.max(to.width, to.height));
  return Uint8Array.from({ length: to.width * to.height }, (_, p) => data[p * 4 + 3]!);
}
