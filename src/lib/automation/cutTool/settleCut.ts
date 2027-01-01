/** The last step of a cut: where it and the colors of its ground do not say the same, it is mended, or somebody looks once, or it says so. */
import { boxOf } from '@/lib/automation/askChain/picture';
import type { Size } from '@/lib/automation/askChain/types';

import { clearGaps } from './clearGaps';
import { closedGaps } from './closedGaps';
import { lookAtPlaces, lookAtWhole, placesOf, type CutEye, type Place } from './cutEye';
import type { Drawn, Finish, Finisher, Kept } from './cutOut';
import { READ_EDGE, withRimShared } from './cutReport';
import { pocketsInHair } from './hairRim';
import { mendCut } from './mendCut';
import { isLineShared } from './rimCheck';
import { sideOf } from './sideOf';
import { shrunk, viewOf } from './small';
import { spotsOf } from './spots';
import { isOfWire } from './wire';

/** The long side of the copy in which the spots are looked for. */
const COPY = 1000;
/** The eye alone opens nothing: it took the gloss on a sheet of steel for a hole, and a bright line in a ring. The rim of a hole has a step of at least this, in Lab; else it stays unclear. */
const RIM = 22;
/** What a fault that the eye names weighs. */
const SAID = 0.2;
/** So many of the unclear places are named by where they lie. */
const NAMED = 2;
/** Of 255: what is covered less is see-through. */
const SOLID = 230;

/** `others` are cuts of the same thing by another finder, for an eye to go by. Where there is none, `how.other` is the second opinion. */
export async function settled(made: Kept, how: Finish, others: readonly Kept[], eye: CutEye | null, finish: Finisher, signal: AbortSignal): Promise<Kept> {
  const { area } = how.one, second = eye ? null : how.other ?? null, view = viewOf(how.photo, area), { part } = view, small = view.small(COPY), before = coverOf(made, area), copied = (cover: Uint8Array): Uint8Array => shrunk(cover, part, COPY), spots = spotsOf(small, copied(before)), fill = spots.all.filter(({ kind }) => kind === 'bite').map(({ cells }) => cells);
  const raw = (second ? [how.one, second.saw ?? second] : [how.one]).map((one) => coverOf(one, area)), rawCopies = raw.map(copied);
  const bitten = fill.length ? mendCut(part, before, small, { fill, open: [] }) : before, gaps = closedGaps(small, copied(bitten));
  // A white bar on white paper is no gap where two finders saw it. In a thing of wire one is enough: no part of it is wide enough for a shade.
  const isWire = gaps.open.length > 0 && isOfWire(bitten, part), isHeld = isWire || (gaps.open.length > 0 && second !== null), isSolid = (p: number): boolean => rawCopies.every((over) => over[p]! >= SOLID), pockets = isHeld && !isWire ? pocketsInHair(gaps.open.filter(isSolid), copied(bitten), small) : null;
  const gapCells = isHeld ? gaps.open.filter((p) => pockets?.[p] || !isSolid(p)) : gaps.open, cleared = gapCells.length ? clearGaps(part, bitten, small, gapCells) : bitten, cellOf = (p: number): number => Math.floor(Math.floor(p / part.width) * small.height / part.height) * small.width + Math.floor(p % part.width * small.width / part.width);
  const filled = isHeld && cleared !== bitten ? cleared.map((value, p) => (value !== bitten[p] && raw.every((over) => over[p]! >= SOLID) && !pockets?.[cellOf(p)] ? bitten[p]! : value)) : cleared;
  // What is open now is no question any more; what the gaps leave unclear is one, unless a spot asks it already.
  const isOpen = new Set(gapCells), told = placesOf(spots).filter(({ cells }) => cells.filter((p) => isOpen.has(p)).length < cells.length / 2), isTold = new Set(told.flatMap(({ cells }) => cells)), places = [...told, ...gaps.unclear.filter((cells) => !cells.some((p) => isTold.has(p))).map((cells) => ({ cells, share: 0, step: 0 }))];
  // A cut that somebody has to look at in any case is not worth a look of its own; where only its rim speaks against it, another finder may tell.
  const isRimAlone = (one: Kept): boolean => withRimShared(one.report, how.thing).use === 'yes', isWorthIt = eye !== null && (made.use === 'yes' || (others.length > 0 && isRimAlone(made)));
  // Its holes are asked about all the same: whoever looks at its outline later cannot open them.
  const isAsked = eye !== null && made.use !== 'no';
  const isGround = isAsked && places.length > 0 ? [...await lookAtPlaces(small, copied(filled), how.thing, places, eye, signal)] : [], isHole = ({ step }: Place, n: number): boolean => isGround[n] === true && step >= RIM;
  // One finder alone fills the holes of a ring. What both saw as solid and is large enough to be told is the thing itself.
  const isPrint = ({ cells }: Place): boolean => second !== null && rawCopies.every((over) => cells.reduce((sum, p) => sum + over[p]!, 0) >= cells.length * SOLID);
  const isUnclear = (one: Place, n: number): boolean => isGround[n] !== false && !isHole(one, n) && !isPrint(one), doubtful = isAsked ? places.flatMap((one, n) => (isUnclear(one, n) ? [n] : [])) : [];
  if (doubtful.length > 0 && eye) {
    const said = await lookAtPlaces(small, copied(filled), how.thing, doubtful.map((n) => places[n]!), eye, signal, true);
    doubtful.forEach((n, i) => { if (said[i] === false) isGround[n] = false; });
  }
  const open = places.filter(isHole).map(({ cells }) => cells), still = places.filter(isUnclear), unclear = still.length, thingBox = boxOf(copied(filled), small.width), unclearAt = [...new Set([...still].sort((a, b) => b.cells.length - a.cells.length).slice(0, NAMED).map(({ cells }) => sideOf(cells.reduce((sum, p) => sum + p % small.width, 0) / cells.length, cells.reduce((sum, p) => sum + Math.floor(p / small.width), 0) / cells.length, thingBox)))];
  let last = made, again = made, cover = filled;
  if (fill.length || gapCells.length || places.length) {
    // What is print or a label is as solid as its thing: the finder sees white letters half as ground.
    const pale = copied(filled), solid = places.flatMap(({ cells }, n) => (isGround[n] === false ? [goingOn(cells, pale, small)] : [])).filter((cells) => cells.some((p) => pale[p]! < SOLID));
    if (open.length || solid.length) cover = mendCut(part, filled, small, { fill: solid, open });
    again = finish({ ...how, cover, unclear, unclearAt }) ?? made;
    // What spoke against it before still does: a filled bite does not prove that there was no other.
    last = made.use === 'yes' ? again : { ...again, use: made.use, say: [...made.say, ...again.say.filter((one) => !made.say.includes(one))] };
  }
  if ((!isWorthIt && !second) || !isRimAlone(again)) return last;
  if (last.use !== 'yes') {
    const read = view.small(READ_EDGE), drawn: readonly Drawn[] = second ? [...others, second] : others, isShared = (over: Uint8Array): boolean => { const line = shrunk(over, part, READ_EDGE); return drawn.every((one) => isLineShared(read, line, shrunk(coverOf(one, area), part, READ_EDGE))); };
    // Where a bite was filled, the line that had it counts too.
    if (!drawn.length || !isShared(cover) || (fill.length > 0 && !isShared(before))) return last;
    last = { ...again, ...withRimShared(again.report, how.thing) };
  }
  if (!eye) return last;
  const wrong = await lookAtWhole(small, copied(cover), how.thing, eye, signal);
  return wrong ? { ...last, use: 'look', say: [...last.say, `A close look at it says: ${wrong}`], report: { ...last.report, doubt: last.report.doubt + SAID } } : last;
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

/** What the cut covers of this part of the photo. */
export function coverOf({ area: its, cover }: Drawn, area: Finish['asked']): Uint8Array {
  if (its.left === area.left && its.top === area.top && its.right === area.right && its.bottom === area.bottom) return cover;
  const width = area.right - area.left, wide = its.right - its.left, out = new Uint8Array(width * (area.bottom - area.top)), left = Math.max(its.left, area.left), right = Math.min(its.right, area.right);
  // One by another finder can lie partly outside of this part.
  if (left < right) for (let y = Math.max(its.top, area.top); y < Math.min(its.bottom, area.bottom); y += 1) out.set(cover.subarray((y - its.top) * wide + left - its.left, (y - its.top) * wide + right - its.left), (y - area.top) * width + left - area.left);
  return out;
}
