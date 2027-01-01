/** The last step of a cut: where it and the colors of its ground do not say the same, it is mended, or somebody looks once, or it says so. */
import { boxOf, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

import { clearGaps } from './clearGaps';
import { closedGaps } from './closedGaps';
import { lookAtPlaces, lookAtWhole, placesOf, type CutEye, type Place } from './cutEye';
import type { Drawn, Finish, Finisher, Kept, Lit } from './cutOut';
import { READ_EDGE, withRimShared } from './cutReport';
import { roomy } from './found';
import { grown } from './grown';
import { pocketsInHair } from './hairRim';
import { mendCut } from './mendCut';
import { hasOpening, openingsOf, shutIn, type Opening } from './paleFaces';
import { isLineShared } from './rimCheck';
import { sideOf } from './sideOf';
import { grownTo, shrunk, viewOf } from './small';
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
/** The soft line round a pale face belongs to it, so many cells of the copy wide; and the room round the thing in which its openings are held against the ground, as a share of its sides. */
const ITS_LINE = 4, AROUND = 0.5;

/** `others` are cuts of the same thing by another finder, for an eye to go by. Where there is none, `how.other` is the second opinion. */
export async function settled(first: Kept, asMade: Finish, others: readonly Kept[], eye: CutEye | null, finish: Finisher, signal: AbortSignal): Promise<Kept> {
  const { how, isFace, made } = withFaces(first, asMade, finish), isOfFace = (cells: readonly number[]): boolean => isFace !== null && mostly(cells, (p) => isFace[p] === 1);
  const { area } = how.one, second = eye ? null : how.other ?? null, view = viewOf(how.photo, area), { part } = view, small = view.small(COPY), before = coverOf(made, area), copied = (cover: Uint8Array): Uint8Array => shrunk(cover, part, COPY), spots = spotsOf(small, copied(before)), fill = spots.all.filter(({ kind }) => kind === 'bite').map(({ cells }) => cells);
  const raw = (second ? [how.one, second.saw ?? second] : [how.one]).map((one) => coverOf(one, area)), rawCopies = raw.map(copied);
  const bitten = fill.length ? mendCut(part, before, small, { fill, open: [] }) : before, seen = closedGaps(small, copied(bitten)), gaps = isFace ? { open: seen.open.filter((p) => !isFace[p]), unclear: seen.unclear.filter((cells) => !isOfFace(cells)) } : seen;
  // A white bar on white paper is no gap, and a white key no hole: where there are two finders, or the thing is of wire, the colors open nothing that one of them saw as solid, but for a pocket in fur.
  const isWire = gaps.open.length > 0 && isOfWire(bitten, part), isHeld = isWire || (gaps.open.length > 0 && second !== null), isSolid = (p: number): boolean => rawCopies.some((over) => over[p]! >= SOLID), pockets = isHeld && !isWire ? pocketsInHair(gaps.open.filter(isSolid), copied(bitten), small) : null;
  const gapCells = isHeld ? gaps.open.filter((p) => pockets?.[p] || !isSolid(p)) : gaps.open, cleared = gapCells.length ? clearGaps(part, bitten, small, gapCells) : bitten, cellOf = (p: number): number => Math.floor(Math.floor(p / part.width) * small.height / part.height) * small.width + Math.floor(p % part.width * small.width / part.width);
  const filled = isHeld && cleared !== bitten ? cleared.map((value, p) => (value !== bitten[p] && raw.some((over) => over[p]! >= SOLID) && !pockets?.[cellOf(p)] ? bitten[p]! : value)) : cleared;
  // What is open now is no question any more; what the gaps leave unclear is one, unless a spot asks it already.
  const isOpen = new Set(gapCells), told = placesOf(spots).filter(({ cells }) => !isOfFace(cells) && cells.filter((p) => isOpen.has(p)).length < cells.length / 2), isTold = new Set(told.flatMap(({ cells }) => cells)), asked: readonly Place[] = [...told, ...gaps.unclear.filter((cells) => !cells.some((p) => isTold.has(p))).map((cells) => ({ cells, share: 0, step: 0 }))], its = facesAmong(asked, copied(filled), small, how, made.box), places = asked.filter((one) => !its.has(one));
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

const sizeOf = (box: Box): Size => ({ width: box.right - box.left, height: box.bottom - box.top });
const mostly = (cells: readonly number[], is: (p: number) => boolean): boolean => cells.filter(is).length * 2 >= cells.length;
/** What these cuts have open, held against the ground all round the thing: a part of the photo that ends close to it has too little of that. */
function heldAgainst(photo: Pixels, box: Box, all: readonly Drawn[]): { readonly size: Size; readonly covers: readonly Uint8Array[]; readonly openings: readonly (readonly Opening[])[]; /** For each cell of the copy of a part of the photo the cell in this one, or -1. */ readonly cellsOf: (area: Box, small: Size) => Int32Array; /** Where in the photo these cells lie. */ readonly inPhoto: (cells: readonly number[]) => Box } {
  const wide = roomy(box, AROUND, photo), copy = viewOf(photo, wide).small(COPY), covers = all.map((one) => shrunk(coverOf(one, wide), sizeOf(wide), COPY)), per = copy.width / (wide.right - wide.left);
  return { size: copy, covers, openings: covers.map((one) => openingsOf(copy, one)), cellsOf: (area, { height, width }) => {
    const by = (area.right - area.left) / width, at = (n: number, from: number, to: number, many: number): number => { const cell = Math.floor(((n + 0.5) * by + from - to) * per); return cell >= many ? -1 : cell; };
    return Int32Array.from({ length: width * height }, (_, p) => { const x = at(p % width, area.left, wide.left, copy.width), y = at(Math.floor(p / width), area.top, wide.top, copy.height); return x < 0 || y < 0 ? -1 : y * copy.width + x; });
  }, inPhoto: (cells) => {
    let left = copy.width, top = copy.height, right = 0, bottom = 0;
    for (const p of cells) { const x = p % copy.width, y = (p - x) / copy.width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
    return within({ left: wide.left + left / per, top: wide.top + top / per, right: wide.left + right / per, bottom: wide.top + bottom / per }, photo);
  } };
}

/** The cut with each pale face filled that a finder took for the ground behind the thing, and its report read anew, as if the finder had seen it. What nobody can tell stays open and is told. */
function withFaces(made: Kept, how: Finish, finish: Finisher): { readonly made: Kept; readonly how: Finish; /** In the copy of the part, with its line. */ readonly isFace: Uint8Array | null } {
  const { one: { area }, other, photo } = how, view = viewOf(photo, area), small = view.small(COPY), none = { made, how, isFace: null }, copied = (one: Drawn): Uint8Array => shrunk(coverOf(one, area), sizeOf(area), COPY), raw: readonly Drawn[] = [how.one, ...(other ? [other.saw ?? other] : [])], own = copied(made);
  // An image model that cleared the ground knew what it had before it.
  if (how.by === 'exact' || ![own, ...raw.slice(1).map(copied)].some((one) => hasOpening(one, small))) return none;
  const { cellsOf, covers: [cover, ...seen], inPhoto, openings: [mine, , its = []], size } = heldAgainst(photo, made.box, [made, ...raw]), all = [...mine!, ...its], faceAt = new Uint8Array(size.width * size.height), faces: (readonly number[])[] = [];
  for (const { cells, shows } of all) if (shows === 'face' && !mostly(cells, (p) => faceAt[p]! > 0)) { faces.push(cells); for (const p of cells) faceAt[p] = faces.length; }
  const either = mine!.filter(({ cells, shows }) => shows === 'either' && !mostly(cells, (p) => faceAt[p]! > 0)), lit = all.flatMap(({ cells, shows }): readonly Lit[] => (shows === 'face' || shows === 'ground' ? [{ box: inPhoto(cells), isFace: shows === 'face' }] : []));
  if (!faces.length && !either.length) return { made: { ...made, lit }, how: { ...how, lit }, isFace: null };
  const box = boxOf(cover!, size.width), placeOf = (cells: readonly number[]): string => sideOf(cells.reduce((sum, p) => sum + p % size.width, 0) / cells.length, cells.reduce((sum, p) => sum + Math.floor(p / size.width), 0) / cells.length, box);
  const at = cellsOf(area, small), isIn = (p: number, n: number): boolean => at[p]! >= 0 && faceAt[at[p]!] === n + 1, around = faces.map((_, n) => grown(Uint8Array.from(own, (_value, p) => Number(isIn(p, n))), small.width, small.height, ITS_LINE)), shut = shutIn(own, small);
  // A thin line of it may part a piece off from the rest.
  const fill = around.map((near, n) => goingOn([...own.keys()].filter((p) => (shut[p] && near[p]) || (own[p]! < SOLID && isIn(p, n))), own, small)), open = fill.filter((cells) => cells.length);
  // A ring that leans outward has the light of a plate, and a lesser finder fills it, too: only what the one that comes after another saw as solid needs no look.
  const refilled = faces.filter((cells, n) => fill[n]!.length && !(other && mostly(cells, (p) => seen[0]![p]! >= 128)));
  const more: Finish = { ...how, lit, refilled: [...new Set(refilled.map(placeOf))], either: [...new Set(either.map(({ cells }) => placeOf(cells)))] }, full = coverOf(made, area), again = open.length || either.length ? finish({ ...more, cover: open.length ? mendCut(view.part, full, small, { fill: open, open: [] }) : full }) : { ...made, lit };
  return again ? { made: again, how: more, isFace: faces.length ? own.map((_, p) => Number(around.some((near) => near[p]))) : null } : none;
}
/** Which of these solid places are a pale face of the thing by their light: asked as if each were open. The light alone takes no doubt away: it counts beside a finder that comes after another. */
function facesAmong(places: readonly Place[], filled: Uint8Array, small: Size, { one: { area }, other, photo }: Finish, box: Box): ReadonlySet<Place> {
  const without = filled.slice();
  for (const { cells } of places) for (const p of cells) without[p] = 0;
  if (!other || !hasOpening(without, small)) return new Set();
  const { cellsOf, openings: [all], size } = heldAgainst(photo, box, [{ area, cover: grownTo(without, small, sizeOf(area)) }]), isFace = new Uint8Array(size.width * size.height), at = cellsOf(area, small);
  for (const { cells, shows } of all!) if (shows === 'face') for (const p of cells) isFace[p] = 1;
  return new Set(places.filter(({ cells }) => mostly(cells, (p) => isFace[at[p]!] === 1)));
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
