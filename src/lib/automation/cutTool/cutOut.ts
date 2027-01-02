/**
 * The tool `cutOut`: a thing out of a photo with the photo's own pixels, whole, with a clean rim, and with what code can say
 * about the cut. The finder is whoever calls's own (the free model of the app); an exact cut by an image model is asked for
 * only when the free one is refused.
 */
import { cut, isEmpty, scaled, whole, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { cutOff, type Side } from '@/lib/automation/askChain/wholeness';
import { partOf, type Picture } from '@/lib/layer/fitToPlace';
import { outlineAtFullSize } from '@/lib/marketplace/outlineAtFullSize';
import { BOX_EDGE, cutOutInBox, OUTLINE_EDGE, sharpenCut } from '@/lib/selection/boxCutout';
import { cutoutEdgeTiles } from '@/lib/selection/cutoutEdgeColor';
import { dimensionText } from '@/lib/shell/copyFormat';

import { cleaned, firmed, lineOnWhite } from './cleanEdge';
import type { CutEye } from './cutEye';
import { BY_COLORS, readCut, SURE, type CutReport } from './cutReport';
import { evenRim } from './evenRim';
import { FINDER_GRID as GRID, meant, openIn, roomy, sameAs, type Found } from './found';
import { keepOwnRim } from './ownRim';
import { both, boxIn, chosenOf, eachRun, filledIn, grownRuns, less, moved, outsideOf, partsOf, pixelsIn, runsAt, runsOf, type Runs } from './runs';
import { placesNamed, samLooks, type SamFinder } from './samLooks';
import { coverOf, settled } from './settleCut';
import { covered, grownTo, viewOf } from './small';
import type { HasSmallFind } from './smallFind';
import { withoutGroundInWire } from './wire';

export type FindThing = ((part: Pixels, signal: AbortSignal) => Promise<Uint8Array>) & HasSmallFind;
export interface CutAsk {
  readonly photo: Pixels;
  /** In the words of the wish: for what is said about it, and for the exact cut. */
  readonly thing: string;
  /** Where to look, in pixels of the photo. Without one SAM looks for the thing by its name; without SAM either it is what stands out in the whole photo. */
  readonly box?: Box | null;
  /** The thing in that box as it was measured before, where nobody typed the box (cutReport.ts). */
  readonly measured?: Box | undefined;
  readonly find: FindThing;
  /** SAM, where this computer has it: it is asked first. Without it all goes on as it did. */
  readonly sam?: SamFinder | null;
  /** A small model that sees pictures, asked only about a cut that nothing else speaks against: whether places that have the ground's color are holes, and whether it is whole and alone. It sees a small copy of the part of the photo. Without it a cut with such places says `look`. */
  readonly eye?: CutEye | null;
  /** The same thing as another finder cut it out, for where no eye looks: what both saw as solid is the thing itself, whatever its color, and a line that both drew is its outline. */
  readonly other?: Second | null;
  /** Another finder cuts it out after this one: the cut tells what this one saw, for its `other`. */
  readonly isFirst?: boolean;
  /** From which share of the thing on a part that lies apart from it, as a tag on its thread, is no crumb. Less than the usual share is for whoever holds such parts against another cut and tells of them. */
  readonly crumb?: number | undefined;
  /** A mask as large as the part it gets, or null when it cannot be had. Paid, and asked at most once: never pass it as `find`, which is asked several times. */
  readonly exact?: (part: Pixels, thing: string, signal: AbortSignal) => Promise<Uint8Array | null>;
  /** When `exact` is asked: only where each free cut is a `no`, or for each cut that is not a `yes`. */
  readonly exactFor?: 'refused' | 'doubtful';
  /** One look, close round the box, and nothing else: what stands beside a thing is not in it. The other way looks from farther off too and mixes what it sees, and among things of one kind it takes a strip of the neighbor along. */
  readonly isClose?: boolean;
}
/** The thing alone, cut to its own box; `left` and `top` say where it lay in the photo. */
export interface CutThing { readonly thing: string; readonly left: number; readonly top: number; readonly pixels: Pixels; readonly report: CutReport; /** Small, with some of the old ground around it: what light it stood in. Alpha is what it covers. */ readonly seen: Picture }
/** An opening in the photo that shows the ground behind the thing, or a pale face of the thing itself. */
export interface Lit { readonly box: Box; readonly isFace: boolean }
export type Cut = (CutThing & {
  readonly ok: true;
  /** `yes`: no eyes are needed. `look`: somebody should look once. `no`: it cannot be used as it is. `say` tells why. */
  readonly use: 'yes' | 'look' | 'no';
  readonly say: readonly string[];
  /** What the finder saw, before the colors of the ground opened anything in it: only where another one comes after it. */
  readonly saw?: Drawn;
  /** What the light says of its larger openings, and of those that only the other finder saw. */
  readonly lit?: readonly Lit[] | undefined;
}) | { readonly ok: false; readonly say: string };

/** Around the box, as a share of its size: the finder needs some ground, and a box is rarely exact. */
const ROOM = 0.08, MORE_ROOM = 0.3, WIDENED = 2;
/** The room of a close look: less of what stands beside the thing is in it. Where the first has more against it than this, the second one counts, too: a few pixels of ground more or less, and a dark bag that came out hollow is whole. */
const CLOSE = [0.03, 0.06];
/** The parts of a photo that the finder is asked about first for this box: whoever knows the box before the words can have them found ahead. */
export const partsAhead = (box: Box, photo: Size, isCloseToo = false): readonly Box[] => { const asked = within(box, photo); return [...(isCloseToo ? [CLOSE[0]!] : []), ROOM, MORE_ROOM].map((room) => roomy(asked, room, photo)); };
/** With no more doubt than this a cut is measured as good. */
export const CLEAN = 0.2;
/** So many steps of the finder's grid from its outline a thing's inside begins; there what is less than solid is pale, unless it is quite clear, and pale spots are small below this share of it. */
const RIM = 4, SOLID = 230, QUITE_CLEAR = 20, SPOTS = 0.05;
/** From this doubt on SAM's cut is only one of several: it took a pale ground for the thing, or hollowed out a jar, while the free finder had it right. */
const SAM_DOUBTS = 0.65;
/** So much of what SAM saw a clean cut by the old way must have. */
const HOLDS = 0.97;
/** The long side of the small picture that tells its light. */
const SEEN = 512;
/** Said with each cut that is not clean where SAM is not there, or did not answer. */
const BETTER = 'With SAM 3.1 set up on this Mac a better cut is possible.', SILENT = 'SAM 3.1 gave no answer this time: with it a better cut is possible.';
export const SAM_HINTS: ReadonlySet<string> = new Set([BETTER, SILENT]);
const SIDES: readonly Side[] = ['left', 'top', 'right', 'bottom'];

export async function cutOut({ box, crumb, exact, exactFor = 'refused', eye, find, isClose, isFirst = false, measured, other: second, photo, sam, thing }: CutAsk, signal: AbortSignal): Promise<Cut> {
  if (isClose && box) return cutClose({ box, eye: eye ?? null, find, isFirst, measured, photo, thing }, signal);
  const places = sam && !box ? await placesNamed(photo, thing, sam, signal) : [];
  if (places.length > 1) return { ok: false, say: `${places.length} things in the photo can be “${thing}”: ${places.map(({ bottom, left, right, top }) => `[${[left, top, right, bottom].join(', ')}]`).join(', ')} (left, top, right, bottom). Give the box of the one that is meant.` };
  const asked = within(box ?? places[0] ?? whole(photo), photo);
  if (isEmpty(asked) || Math.min(asked.right - asked.left, asked.bottom - asked.top) < 8) return { ok: false, say: `The box for “${thing}” lies outside the photo, which is ${dimensionText(photo.width, photo.height)}.` };
  const tried: Kept[] = [], from = new Map<Kept, Finish>(), isClean = (one: Found, agrees: number | null, by: CutReport['by'] = one.grid === GRID ? 'finder' : 'colors'): boolean => { const how: Finish = { photo, thing, asked, measured, one, agrees, by, other: second }, made = finished(how); if (made) { tried.push(made); from.set(made, how); } return made?.use === 'yes'; };
  /** The chosen one, once more: its bites filled, its holes opened, and what stays unclear said. */
  const last = (made: Kept): Promise<Kept> => settled(made, from.get(made)!, made.report.by === 'sam' ? tried.filter(({ report }) => report.by === 'finder') : [], eye ?? null, finished, signal);
  const bySam = sam ? await samLooks(photo, asked, thing, sam, find, signal) : null;
  const free = async (): Promise<Kept | null> => {
    if (bySam && isClean(bySam, bySam.agrees, 'sam')) return last(tried[0]!);
    // Looked for twice, near and with more room. What two looks see alike is sure; where they part, the colors are the third opinion.
    const byModel = await looks(photo, asked, find, signal, crumb), same = byModel.length > 1 ? sameAs(byModel[0]!, byModel[1]!) : 0, sure = same >= SURE && byModel.some((one) => isClean(one, same));
    if (!sure) {
      const colors = await byGround(photo, asked, byModel, signal), third = byModel.map((one) => (colors ? sameAs(one, colors) : 0)), most = Math.max(0, ...third);
      // The finder sees the outline best, and the colors what is inside of it.
      const [near, wide] = byModel, vote = near && wide && colors && voted([near, wide, colors], photo, asked, crumb);
      if (vote) isClean(filledBy(vote, colors), Math.max(same, most));
      if (same < SURE) byModel.forEach((one, n) => { isClean(colors ? filledBy(one, colors) : one, Math.max(same, third[n]!)); });
      // It takes long, and one found by its colors alone never has less doubt than this: it is made only where it can still win.
      if (colors && !tried.some(({ report }) => report.doubt <= BY_COLORS)) {
        // The model may see only the print of a book or a shirt: then the colors have to agree with themselves.
        const wider = most < SURE ? await byGround(photo, roomy(asked, 0.05, photo), byModel, signal) : null;
        isClean(colors, wider ? Math.max(most, sameAs(colors, wider)) : most);
      }
    }
    // Beside a cut by SAM with little doubt only a clean one counts that has all of what SAM saw: the old way's own doubt weighs less than it should.
    const isSam = ({ report }: Kept): boolean => report.by === 'sam', isSure = (one: Kept): boolean => isSam(one) && one.report.doubt < SAM_DOUBTS, least = (all: readonly Kept[]): Kept | undefined => [...all].sort((one, other) => one.report.doubt - other.report.doubt)[0];
    const [first] = tried, best = first?.use === 'look' && isSure(first) ? tried.find((one) => one.use === 'yes' && holds(one, first)) ?? first : least(tried);
    if (!best) return null;
    const made = await last(best);
    if (!isSam(made) || isSure(made)) return made;
    // The last look at it can raise its doubt past the line.
    const other = least(tried.filter((one) => !isSam(one))), again = other && await last(other);
    return again && again.report.doubt < made.report.doubt ? again : made;
  };
  let made = await free();
  // Where the photo itself ends the thing no paid outline is let in: it would be money for nothing. That it only reaches the end says less: a wrong cut does.
  if (exact && made?.use !== 'yes' && !made?.report.cutOff.length && (exactFor === 'doubtful' || tried.every(({ use }) => use === 'no'))) {
    const mine = await byMask(photo, asked, (part) => exact(part, thing, signal), signal), how: Finish | null = mine && { photo, thing, asked, one: mine, agrees: null, by: 'exact' }, raw = how && finished(how);
    if (raw) { from.set(raw, how); const paid = await last(raw); if (!made || paid.use === 'yes' || paid.report.doubt < made.report.doubt) made = paid; }
  }
  const hint = !sam ? BETTER : bySam ? null : SILENT;
  if (!made) return { ok: false, say: `Nothing that stands out was found in the box for “${thing}”. Give a box around all of it.${hint ? ` ${hint}` : ''}` };
  return chosen(!hint || made.use === 'yes' || made.report.by === 'exact' ? made : { ...made, say: [...made.say, hint] }, photo, thing, isFirst);
}
async function cutClose({ box, eye, find, isFirst, measured, photo, thing }: Required<Pick<CutAsk, 'eye' | 'find' | 'isFirst' | 'photo' | 'thing'>> & Pick<Finish, 'measured'> & { readonly box: Box }, signal: AbortSignal): Promise<Cut> {
  const asked = within(box, photo);
  let best: { readonly made: Kept; readonly how: Finish } | null = null;
  for (const room of CLOSE) {
    const area = roomy(asked, room, photo), found = isEmpty(asked) ? null : meant(await find(viewOf(photo, area).part, signal), area, asked), how: Finish | null = found && { photo, thing, asked, measured, one: { ...found, area, grid: GRID }, agrees: null, by: 'finder' }, made = how && finished(how);
    signal.throwIfAborted();
    if (made && !runsOut(made, area, photo) && (!best || made.report.doubt < best.made.report.doubt)) best = { made, how };
    if (best && best.made.report.doubt <= CLEAN) break;
  }
  return best ? chosen(await settled(best.made, best.how, [], eye, finished, signal), photo, thing, isFirst) : { ok: false, say: `Nothing that stands out was found close round the box for “${thing}”.` };
}
/** A close look ends near the box: a thing that runs into that end, and not into the end of the photo, is cut off there. */
const runsOut = ({ box }: Kept, area: Box, photo: Pixels): boolean => (box.left <= area.left + 1 && area.left > 0) || (box.top <= area.top + 1 && area.top > 0) || (box.right >= area.right - 1 && area.right < photo.width) || (box.bottom >= area.bottom - 1 && area.bottom < photo.height);
/** One of several cuts, as what it covers of the part it was found in. Pixels are made of the chosen one alone, and there the old ground that still shines through its rim is taken out. */
export interface Kept {
  readonly use: 'yes' | 'look' | 'no'; readonly say: readonly string[]; readonly report: CutReport;
  readonly area: Box; readonly cover: Uint8Array; /** In the photo. */ readonly box: Box;
  /** What the finder saw. */
  readonly saw: Drawn;
  readonly lit?: readonly Lit[] | undefined;
}
function chosen({ area, box, cover: read, lit, report, saw, say, use }: Kept, photo: Pixels, thing: string, isFirst = false): Cut {
  // Made firm only now: the report has to hear the finder's doubt.
  const { part } = viewOf(photo, area), { height, width } = part, cover = firmed(part, read, GRID), clean = cut(photo, area), seen = partOf({ width, height, data: new Uint8Array(part.data.buffer) }, { x: 0, y: 0, w: width, h: height }, Math.min(1, SEEN / Math.max(width, height)), cover);
  for (const { pixels, rect } of cutoutEdgeTiles({ width, height, rgba: new Uint8Array(clean.data), kept: cover })) for (let y = 0; y < rect.h; y += 1) clean.data.set(pixels.subarray(y * rect.w * 4, (y + 1) * rect.w * 4), ((rect.y + y) * width + rect.x) * 4);
  keepOwnRim(part, clean, cover, GRID);
  return { ok: true, seen, thing, left: box.left, top: box.top, pixels: covered(clean, { left: 0, top: 0 }, cover, width, { left: box.left - area.left, top: box.top - area.top, right: box.right - area.left, bottom: box.bottom - area.top }), report, use, say, ...(isFirst ? { saw } : {}), ...(lit ? { lit } : {}) };
}
/** What a cut covers of a part of the photo. */
export type Drawn = Pick<Kept, 'area' | 'cover'>;
/** The finished cut of another finder, and what that one saw before the colors of the ground opened anything in it. */
export type Second = Drawn & { readonly saw?: Drawn | undefined };
/** All that a cut is finished from; with `cover` the outline is known already, in the part `one` was found in. */
export interface Finish { readonly photo: Pixels; readonly thing: string; readonly asked: Box; readonly measured?: Box | undefined; readonly one: Found; readonly agrees: number | null; readonly by: CutReport['by']; readonly other?: Second | null | undefined; readonly cover?: Uint8Array; readonly unclear?: number; readonly unclearAt?: readonly string[]; readonly refilled?: readonly string[]; readonly either?: readonly string[]; readonly lit?: readonly Lit[] }
export type Finisher = (how: Finish) => Kept | null;
/** Whether a cut has all of what another one has. */
function holds(one: Kept, other: Kept): boolean {
  const solid = ({ area, cover }: Kept): ReturnType<typeof runsOf> => runsOf(cover, area.right - area.left, area.bottom - area.top, 128), mine = solid(one), its = solid(other);
  return pixelsIn(both(moved(its, other.area.left - one.area.left, other.area.top - one.area.top, mine.width, mine.height), mine)) >= pixelsIn(its) * HOLDS;
}

/** `reaches`: how far a free look saw it go. The box that was asked for can end inside of it, and then a corner would be cut off. */
async function byMask(photo: Pixels, asked: Box, exact: (part: Pixels, area: Box) => Promise<Uint8Array | null>, signal: AbortSignal, reaches: Box | null = null): Promise<Found | null> {
  const near = roomy(asked, 0.25, photo), isPast = reaches !== null && (reaches.left < near.left || reaches.top < near.top || reaches.right > near.right || reaches.bottom > near.bottom), far = isPast ? roomy(reaches, 0.05, photo) : near;
  const area: Box = { left: Math.min(near.left, far.left), top: Math.min(near.top, far.top), right: Math.max(near.right, far.right), bottom: Math.max(near.bottom, far.bottom) }, clear = await exact(cut(photo, area), area), mine = clear && meant(clear, area, asked);
  signal.throwIfAborted();
  return mine && { ...mine, area, grid: GRID };
}
/** The same with a mask that whoever calls gets elsewhere: from an image model that cleared the ground, now or before. `area`: which part of the photo it is asked about. */
export async function cutByMask({ box, eye, photo, reaches, thing }: Pick<CutAsk, 'box' | 'eye' | 'photo' | 'thing'> & { readonly reaches?: Box | null }, exact: (part: Pixels, area: Box) => Promise<Uint8Array | null>, signal: AbortSignal): Promise<Cut> {
  const asked = within(box ?? whole(photo), photo), one = await byMask(photo, asked, exact, signal, reaches), how: Finish | null = one && { photo, thing, asked, one, agrees: null, by: 'exact' }, made = how && finished(how);
  return made ? chosen(await settled(made, how, [], eye ?? null, finished, signal), photo, thing) : { ok: false, say: `The image model did not show “${thing}” where it lies in the photo.` };
}

/** The finder's looks at it, near and with more room; print on a thing is ground to the one and not to the other. */
async function looks(photo: Pixels, asked: Box, find: FindThing, signal: AbortSignal, crumb?: number): Promise<readonly Found[]> {
  let area = roomy(asked, ROOM, photo), best: ReturnType<typeof meant> = null;
  for (let again = 0; ; again += 1) {
    const raw = await find(viewOf(photo, area).part, signal);
    signal.throwIfAborted();
    best = meant(raw, area, asked, crumb);
    const at = best && boxIn(runsOf(best.cover, area.right - area.left, area.bottom - area.top, 128)), size = { width: area.right - area.left, height: area.bottom - area.top };
    if (!at || again >= WIDENED) break;
    // It runs into a side that is not the end of the photo: the box was too small there.
    const hits = SIDES.filter((side) => (side === 'left' ? area.left > 0 && at.left <= 1 : side === 'top' ? area.top > 0 && at.top <= 1 : side === 'right' ? area.right < photo.width && at.right >= size.width - 1 : area.bottom < photo.height && at.bottom >= size.height - 1));
    if (!hits.length) break;
    const x = Math.round(size.width * MORE_ROOM), y = Math.round(size.height * MORE_ROOM);
    area = within({ left: area.left - (hits.includes('left') ? x : 0), top: area.top - (hits.includes('top') ? y : 0), right: area.right + (hits.includes('right') ? x : 0), bottom: area.bottom + (hits.includes('bottom') ? y : 0) }, photo);
  }
  const wide = roomy(asked, MORE_ROOM, photo), again = meant(await find(viewOf(photo, wide).part, signal), wide, asked, crumb);
  signal.throwIfAborted();
  return [...(best ? [{ ...best, area, grid: GRID }] : []), ...(again ? [{ ...again, area: wide, grid: GRID }] : [])];
}

/** By color and edges against the ground around the box: finds what the model takes for a ground with a print on it, a book or a shirt. */
async function byGround(photo: Pixels, asked: Box, byModel: readonly Found[], signal: AbortSignal): Promise<Found | null> {
  const area = roomy(asked, 0.25, photo), { part } = viewOf(photo, area), copy = (edge: number): Small => { const { data, height, width } = scaled(part, edge); return { width, height, data: new Uint8Array(data.buffer) }; }, small = copy(BOX_EDGE), larger = copy(OUTLINE_EDGE), by = small.width / part.width;
  const x = Math.round((asked.left - area.left) * by), y = Math.round((asked.top - area.top) * by), thing = await cutOutInBox(small, { x, y, width: Math.round((asked.right - area.left) * by) - x, height: Math.round((asked.bottom - area.top) * by) - y }, () => new Promise((resolve) => { setTimeout(resolve, 0); }));
  signal.throwIfAborted();
  if (!thing) return null;
  const found = meant(grownTo(sharpenCut(larger, thing, small.width, small.height).map((value) => value * 255), larger, part), area, asked);
  if (found && byModel.length) {
    const open = byModel.map((one) => openIn(one, part, area, asked));
    const [one, other = one] = open as [Uint8Array, Uint8Array?];
    for (let p = 0; p < found.cover.length; p += 1) if (one[p] && other[p]) found.cover[p] = 0;
  }
  return found && { ...found, area, grid: OUTLINE_EDGE };
}
type Small = Parameters<typeof cutOutInBox>[0];

/** What at least two of three say of each pixel: the one sees print as ground, another loses a handle, the third takes a cord along. */
function voted(all: readonly [Found, Found, Found], photo: Size, asked: Box, crumb?: number): Found | null {
  const area = within({ left: Math.min(...all.map((one) => one.area.left)), top: Math.min(...all.map((one) => one.area.top)), right: Math.max(...all.map((one) => one.area.right)), bottom: Math.max(...all.map((one) => one.area.bottom)) }, photo), width = area.right - area.left, raw = new Uint8Array(width * (area.bottom - area.top));
  const nothing = new Uint8Array(width), rows = all.map(() => new Uint8Array(width)) as [Uint8Array, Uint8Array, Uint8Array], [ones, twos, threes] = rows;
  for (let y = area.top, p = 0; y < area.bottom; y += 1) {
    all.forEach(({ area: at, cover }, n) => { const wide = at.right - at.left, from = (y - at.top) * wide; rows[n]!.set(nothing); if (y >= at.top && y < at.bottom) rows[n]!.set(cover.subarray(from, from + wide), at.left - area.left); });
    for (let x = 0; x < width; x += 1, p += 1) { const a = ones[x]!, b = twos[x]!, c = threes[x]!, low = a < b ? a : b, high = a < b ? b : a, most = high < c ? high : c; raw[p] = low > most ? low : most; }
  }
  const mine = meant(raw, area, asked, crumb);
  return mine && { ...mine, area, grid: GRID };
}
/** Pale parts of a thing are see-through to the finder: away from its outer rim it is as solid as its colors say, and small pale spots are solid in any case. An opening is quite clear, not pale. */
function filledBy(one: Found, colors: Found): Found {
  const { area, cover, grid } = one, width = area.right - area.left, height = area.bottom - area.top, [body, solid, full] = runsAt(cover, width, height, 128, SOLID, 255) as [Runs, Runs, Runs], under = outsideOf(body), parts = partsOf(under, 0), covers = new Float64Array(parts.parts.length + 1);
  const inside = outsideOf(grownRuns(chosenOf(under, parts, ({ touchesFrame }) => touchesFrame), Math.ceil(RIM * Math.max(width, height) / grid)));
  eachRun(under, (from, end, run) => { const id = parts.ids[run]!; if (!parts.parts[id - 1]!.touchesFrame) for (let p = from; p < end; p += 1) covers[id]! += cover[p]!; });
  const wide = colors.area.right - colors.area.left, pale = less(less(inside, solid), chosenOf(under, parts, ({ id, pixels }) => covers[id]! / pixels <= QUITE_CLEAR)), all = pixelsIn(body), areSpots = pixelsIn(pale) < all * SPOTS;
  let filled = 0, out: Uint8Array | null = null;
  const fill = (p: number, says: number): void => { if (says > cover[p]!) { out ??= cover.slice(); if (says - cover[p]! > 64) filled += 1; out[p] = says; } };
  if (areSpots) eachRun(pale, (from, end) => { for (let p = from; p < end; p += 1) fill(p, 255); });
  const open = less(inside, full);
  eachRun(areSpots ? less(open, pale) : open, (from, end) => {
    const y = Math.floor(from / width) + area.top, x = from % width + area.left;
    if (y >= colors.area.top && y < colors.area.bottom) for (let p = from, q = (y - colors.area.top) * wide + x - colors.area.left, u = x; p < end; p += 1, q += 1, u += 1) if (u >= colors.area.left && u < colors.area.right) fill(p, colors.cover[q]!);
  });
  return { ...one, cover: out ?? cover, filled: all ? filled / all : 0 };
}
/** A spot inside of it is a fleck and no opening when nowhere more than so little is seen through it, and it is no larger than this share of the thing. */
const FLECK = 100, FLECK_SHARE = 0.0005;
/** The finder is unsure at single spots of a pattern: on another ground each of them would shine through. */
function withoutFlecks(cover: Uint8Array, width: number, height: number): Uint8Array {
  const [body, solid] = runsAt(cover, width, height, 128, SOLID) as [Runs, Runs], pale = outsideOf(solid), parts = partsOf(pale, 0), all = pixelsIn(body), isLarge = parts.parts.map(({ pixels, touchesFrame }) => touchesFrame || pixels > all * FLECK_SHARE);
  eachRun(pale, (from, end, run) => { const n = parts.ids[run]! - 1; for (let p = from; p < end && !isLarge[n]; p += 1) if (cover[p]! < FLECK) isLarge[n] = true; });
  return isLarge.every(Boolean) ? cover : filledIn(cover.slice(), chosenOf(pale, parts, ({ id }) => !isLarge[id - 1]), 255);
}
/** The line drawn for what a finder saw: the same one is asked for again when its colors had nothing to fill. */
const DRAWN = new WeakMap<Uint8Array, Uint8Array>();
function drawn(part: Pixels, rough: Uint8Array, grid: number): Uint8Array {
  const had = DRAWN.get(rough);
  if (had) return had;
  const made = withoutFlecks(withoutGroundInWire(part, evenRim(part, cleaned(part, outlineAtFullSize({ width: part.width, height: part.height, rgba: part.data }, rough, grid) ?? lineOnWhite(part, rough, grid) ?? rough, grid), grid)), part.width, part.height);
  DRAWN.set(rough, made);
  return made;
}
/** The outline on the photo's own edge, and the report. */
export function finished({ agrees, asked, by, cover: known, either, lit, one: { area, cover: rough, filled = 0, grid, isLeftOut = false, loose }, measured, other, photo, refilled, thing, unclear, unclearAt }: Finish): Kept | null {
  const view = viewOf(photo, area), width = area.right - area.left, height = area.bottom - area.top, cover = known ? withoutFlecks(known, width, height) : drawn(view.part, rough, grid), box = boxIn(runsOf(cover, width, height, 1));
  if (!box) return null;
  const read = readCut({ by, view, cover, other: other && (() => coverOf(other, area)), area, asked, measured, thing, agrees, filled, isLeftOut, loose, unclear, unclearAt, refilled, either, ends: cutOff(cover, photo, area), touches: SIDES.filter((side) => (side === 'left' ? area.left > 0 && box.left <= 1 : side === 'top' ? area.top > 0 && box.top <= 1 : side === 'right' ? area.right < photo.width && box.right >= width - 1 : area.bottom < photo.height && box.bottom >= height - 1)) });
  return { ...read, area, cover, lit, saw: { area, cover: rough }, box: { left: area.left + box.left, top: area.top + box.top, right: area.left + box.right, bottom: area.top + box.bottom } };
}
