/** What code can say about a cut before anybody uses it: is it whole, did something else come along, does its rim fade out, where did it stand. */
import { outlineOn } from '@/lib/automation/askChain/maskReport';
import { boxOf, whole } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import type { Side } from '@/lib/automation/askChain/wholeness';
import { measureOutline } from '@/lib/marketplace/outlineFault';

import { openingsWithLoosePieces } from './adrift';
import { grown } from './grown';
import { sharedHair } from './hairRim';
import { below } from './labelled';
import { checkRim, RIM_DOUBT, rimStretches, type RimCheck } from './rimCheck';
import { partsOf, runsOf } from './runs';
import { shrunk, type PartView } from './small';
import { sideOf } from './sideOf';
import { faintShare } from './wire';

export interface CutReport {
  /** Who told it from its ground: SAM, the free finder, the colors alone, or the exact cut that was asked for. */
  readonly by: 'sam' | 'finder' | 'colors' | 'exact';
  /** In the photo it was cut from. */
  readonly box: Box;
  /** Where the photo itself ends the thing: on a new ground one would see a flat cut there. */
  readonly cutOff: readonly Side[];
  /** Where it runs on into something beside it. */
  readonly touches: readonly Side[];
  readonly pieces: number;
  /** Small parts found beside it and left out. */
  readonly loose: number;
  readonly holes: number;
  /** The share of it that is half see-through well away from its rim. */
  readonly unsureInside: number;
  /** The share of it that the finder saw through and that was filled because its colors are not those of the ground. */
  readonly filled: number;
  /** How wide the rim fades out in its softest tenth, as a share of the thing's long side: fur, a halo, or no edge to see. */
  readonly soft: number;
  /** How far its outline wavers where the photo shows no clear edge, as where fur hides a foot; from 1 on one sees it. Fur that another finder drew as well counts only at the foot. */
  readonly ragged: number;
  /** Where it does, in the photo it was cut from, with room on both sides of the line: what is missing there lies beyond it. */
  readonly raggedAt: Box | null;
  /** Where its outline does not lie on the edge that the photo shows. */
  readonly rim: RimCheck;
  /** The share of its outline at which a thing of wire has nearly the color of its ground; 0 for anything else. */
  readonly faint: number;
  /** Where the openings lie, in words, in which a piece of it hangs free. */
  readonly adrift: readonly string[];
  /** At those stretches another finder drew the same line. */
  readonly isRimShared: boolean;
  /** Something that lies against it, seen by one finder and not counted to it by the other, was left out. */
  readonly isLeftOut: boolean;
  /** How much of the rim has something else beside it than the two grounds, a table and a wall, that are around most of it: a hand that holds it, a neighbor. */
  readonly beside: number;
  /** The side at which most of the box it was asked in stayed empty, and how much of the box: then only a part of it was found. */
  readonly empty: { readonly side: Side; readonly share: number };
  /** How far it reaches past the box it was asked in, as a share of the box: a thing in front of it came along, or the box was too small. */
  readonly past: { readonly side: Side; readonly share: number };
  /** How far another look at the photo said the same; null for an exact cut. */
  readonly agrees: number | null;
  /** Places in it that have the color of the ground, and nobody told whether they are holes or its own print. */
  readonly unclear: number;
  /** Where the largest of them lie, in words: “at the bottom left”. */
  readonly unclearAt: readonly string[];
  /** Where, in words, a pale face of it was taken for the ground and filled again by nothing but its light. */
  readonly refilled: readonly string[];
  /** Where it is open, in words, and the photo does not tell the ground from a pale face of it. */
  readonly either: readonly string[];
  /** Where it touched the ground, in pixels of the photo; `tilt` in degrees, clockwise. */
  readonly foot: { readonly y: number; readonly left: number; readonly right: number; readonly tilt: number } | null;
  /** All that speaks against it in one number; 0 for a clean one. */
  readonly doubt: number;
}

/** The report is made on a copy this large: enough for the rim, and quick. */
export const READ_EDGE = 1200;
/** So far out from the rim the colors are read, from and to, and so far in from it begins the inside, in pixels of the copy. */
const OUTSIDE = 6, REACH = 11, INSIDE = 5;
/** Half see-through; and the squares, so many to a side, in which the rim is measured. */
const CLEAR = 26, SOLID = 230, SQUARES = 24;
/** The lowest part of a thing is what it stands on, as a share of its height. */
const FOOT = 0.05;

export interface CutToRead {
  /** The thing itself as it was measured before, where the box around it is no person's: what is empty in that is room, and no part of the thing that was missed. */
  readonly measured?: Box | undefined;
  readonly by: CutReport['by'];
  /** The part of the photo, and what is covered of it at full size. */
  readonly view: PartView; readonly cover: Uint8Array;
  /** What another finder covered of the same part. */
  readonly other?: (() => Uint8Array) | null | undefined;
  /** Where that part lies in the whole photo. */
  readonly area: Box; readonly asked: Box; readonly thing: string; readonly agrees: number | null; readonly filled: number; readonly isLeftOut: boolean; readonly loose: number; readonly ends: readonly Side[]; readonly touches: readonly Side[]; readonly unclear?: number | undefined; readonly unclearAt?: readonly string[] | undefined; readonly refilled?: readonly string[] | undefined; readonly either?: readonly string[] | undefined;
}
export function readCut({ agrees, area, asked, by: way, cover: full, either = [], ends, filled, isLeftOut, loose, measured: known, other, refilled = [], thing, touches, unclear = 0, unclearAt = [], view }: CutToRead): { readonly report: CutReport; readonly use: 'yes' | 'look' | 'no'; readonly say: readonly string[] } {
  const { box: found, by, stands, ...measured } = measuredOf(view, full, area), { ragged, raggedAt, short } = other && (measured.ragged >= 1 || measured.rim.short > RIM_DOUBT.short) ? besidesHair(view, full, other(), area) : { ragged: measured.ragged, raggedAt: measured.raggedAt, short: measured.rim.short };
  const inPhoto = ({ bottom, left, right, top }: Box): Box => ({ left: Math.round(area.left + left * by), top: Math.round(area.top + top * by), right: Math.round(area.left + right * by), bottom: Math.round(area.top + bottom * by) }), box: Box = found ? inPhoto(found) : area;
  const report: Omit<CutReport, 'doubt'> = {
    by: way, box, cutOff: ends, touches, pieces: measured.pieces, loose, holes: measured.holes, unsureInside: measured.unsureInside, filled, soft: measured.soft, ragged, raggedAt: ragged >= 1 && raggedAt ? inPhoto(raggedAt) : null, rim: { ...measured.rim, short }, faint: measured.faint, adrift: measured.adrift, isRimShared: false, isLeftOut, beside: measured.beside, empty: mostOf(known ?? asked, box, 1), past: pastOf(asked, box), agrees, unclear, unclearAt, refilled, either,
    foot: stands && { y: Math.round(area.top + stands.y * by), left: Math.round(area.left + stands.left * by), right: Math.round(area.left + stands.right * by), tilt: stands.tilt },
  };
  const { doubt, say, use } = judged(report, thing);
  return { report: { ...report, doubt }, use, say };
}

/** What is measured on the copy says the same of the same cover, however it is judged. */
type Measured = Pick<CutReport, 'pieces' | 'holes' | 'unsureInside' | 'soft' | 'ragged' | 'raggedAt' | 'rim' | 'faint' | 'adrift' | 'beside'> & { readonly by: number; readonly box: Box | null; readonly stands: ReturnType<typeof footOf> };
const MEASURED = new WeakMap<Uint8Array, Measured>();
function measuredOf(view: PartView, full: Uint8Array, area: Box): Measured {
  const had = MEASURED.get(full);
  if (had) return had;
  const width = area.right - area.left, photo = view.small(READ_EDGE), cover = shrunk(full, { width, height: area.bottom - area.top }, READ_EDGE), first = outlineOn(photo, cover, whole(photo)), under = runsOf(cover, photo.width, photo.height, 128, true), made: Measured = {
    by: width / photo.width, box: first?.box ?? null, pieces: first?.pieces ?? 0, holes: partsOf(under, 0).parts.filter(({ touchesFrame }) => !touchesFrame).length, unsureInside: insideOf(cover, photo.width, photo.height), soft: softOf(cover, photo.width, photo.height),
    ...raggedIn(photo, cover), rim: checkRim(photo, cover), faint: faintShare(photo, cover), adrift: [...new Set(openingsWithLoosePieces(cover, photo).map(({ bottom, left, right, top }) => sideOf((left + right) / 2, (top + bottom) / 2, first?.box ?? null)))], beside: strangers(aroundOf(photo, cover)), stands: footOf(cover, photo.width),
  };
  MEASURED.set(full, made);
  return made;
}
/** So much of its own length is the room round a stretch that wavers. */
const ROOM = 0.25;
/** The worst stretch that wavers, with its place on the copy, of those that count. */
function raggedIn(photo: Pixels, cover: Uint8Array, counts: (place: Box) => boolean = () => true): Pick<Measured, 'ragged' | 'raggedAt'> {
  const { height, width } = photo, worst = measureOutline({ width, height, rgba: photo.data }, cover).find(({ place, reason }) => reason === 'outline-ragged' && counts(place));
  if (!worst) return { ragged: 0, raggedAt: null };
  const { bottom, left, right, top } = worst.place, room = ROOM * Math.max((right - left) * width, (bottom - top) * height);
  return { ragged: worst.amount, raggedAt: { left: Math.max(0, left * width - room), top: Math.max(0, top * height - room), right: Math.min(width, right * width + room), bottom: Math.min(height, bottom * height + room) } };
}
/** How far the outline wavers and misses the photo's edge at short stretches, apart from hair that another finder drew as well. */
function besidesHair(view: PartView, full: Uint8Array, other: Uint8Array, area: Box): Pick<Measured, 'ragged' | 'raggedAt'> & { readonly short: number } {
  const size = { width: area.right - area.left, height: area.bottom - area.top }, photo = view.small(READ_EDGE), cover = shrunk(full, size, READ_EDGE), isHair = sharedHair(cover, shrunk(other, size, READ_EDGE), photo);
  return {
    ...raggedIn(photo, cover, (place) => !isHair(rimIn(cover, photo, place))),
    short: rimStretches(photo, cover).reduce((sum, { cells, kind, share: its }) => sum + (kind !== 'open' && its <= RIM_DOUBT[kind] && !isHair(cells) ? its : 0), 0),
  };
}

/** The side at which most of the box is empty (1), or past which it reaches farthest (-1). */
function mostOf(asked: Box, box: Box, way: 1 | -1): CutReport['empty'] {
  const wide = asked.right - asked.left, high = asked.bottom - asked.top;
  return ([['left', (box.left - asked.left) / wide], ['top', (box.top - asked.top) / high], ['right', (asked.right - box.right) / wide], ['bottom', (asked.bottom - box.bottom) / high]] as const).map(([side, share]) => ({ side, share: Math.max(0, share * way) })).reduce((most, one) => (one.share > most.share ? one : most));
}

/** Below the box first: see LOWER. */
function pastOf(asked: Box, box: Box): CutReport['past'] {
  const below = (box.bottom - asked.bottom) / (asked.bottom - asked.top);
  return below > LOWER ? { side: 'bottom', share: below } : mostOf(asked, box, -1);
}

/** A thin chain is all rim: only what has nothing clear near it is inside. */
function insideOf(cover: Uint8Array, width: number, height: number): number {
  const out = grown(below(cover, CLEAR), width, height, INSIDE);
  let all = 0, unsure = 0;
  for (let p = 0; p < cover.length; p += 1) { if (cover[p]! >= CLEAR) all += 1; if (cover[p]! >= CLEAR && cover[p]! < SOLID && !out[p]) unsure += 1; }
  return all ? unsure / all : 1;
}

const isRim = (cover: Uint8Array, width: number, p: number): boolean => cover[p]! >= 128 && !(cover[p - 1]! >= 128 && cover[p + 1]! >= 128 && cover[p - width]! >= 128 && cover[p + width]! >= 128);
/** The outline in a place that is given in shares of the copy. */
function rimIn(cover: Uint8Array, { height, width }: Pixels, { bottom, left, right, top }: Box): number[] {
  const out: number[] = [];
  for (let y = Math.floor(top * height), end = Math.min(height, Math.ceil(bottom * height)); y < end; y += 1) for (let x = Math.floor(left * width); x < Math.min(width, Math.ceil(right * width)); x += 1) if (isRim(cover, width, y * width + x)) out.push(y * width + x);
  return out;
}

/** Square by square, how many half see-through pixels there are to one of the rim; the tenth of the rim with the most counts, for one bad side is enough. */
function softOf(cover: Uint8Array, width: number, height: number): number {
  const box = boxOf(cover, width);
  if (!box) return 1;
  const long = Math.max(box.right - box.left, box.bottom - box.top), size = long / SQUARES, half = new Map<number, number>(), rim = new Map<number, number>(), add = (to: Map<number, number>, key: number): void => { to.set(key, (to.get(key) ?? 0) + 1); };
  for (let p = 0; p < width * height; p += 1) { const isHalf = cover[p]! >= CLEAR && cover[p]! < SOLID, isAtRim = isRim(cover, width, p); if (!isHalf && !isAtRim) continue; const square = Math.floor(Math.floor(p / width) / size) * width + Math.floor(p % width / size); if (isHalf) add(half, square); if (isAtRim) add(rim, square); }
  const per = [...rim].filter(([, n]) => n > 4).map(([square, n]) => ({ n, wide: (half.get(square) ?? 0) / n })).sort((a, b) => b.wide - a.wide), all = per.reduce((sum, { n }) => sum + n, 0);
  let sum = 0;
  for (const { n, wide } of per) { sum += n; if (sum >= all / 10) return wide / long; }
  return 0;
}

/** The colors just outside of the rim, where there is thing on one side and ground on the other all the way. */
function aroundOf(photo: Pixels, cover: Uint8Array): number[][] {
  const { height, width } = photo, solid = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? 0 : cover[y * width + x]! / 255), out: number[][] = [];
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    if ((x + y) % 2 || !isRim(cover, width, y * width + x)) continue;
    // Outward, from the slope of the cover over some pixels.
    let nx = 0, ny = 0;
    for (let v = -4; v <= 4; v += 1) for (let u = -4; u <= 4; u += 1) { const by = solid(x + u, y + v); nx -= u * by; ny -= v * by; }
    const long = Math.hypot(nx, ny), at = (by: number): readonly [number, number] => [Math.round(x + nx / long * by), Math.round(y + ny / long * by)];
    if (long < 1 || solid(...at(-REACH)) < 0.9 || solid(...at(REACH)) > 0.1) continue;
    const sum = [0, 0, 0];
    for (let t = OUTSIDE; t <= REACH; t += 1) { const [u, v] = at(t), p = (Math.min(height - 1, Math.max(0, v)) * width + Math.min(width - 1, Math.max(0, u))) * 4; for (let c = 0; c < 3; c += 1) sum[c]! += photo.data[p + c]!; }
    out.push(sum.map((value) => value / (REACH - OUTSIDE + 1)));
  }
  return out;
}

type Hue = readonly [number, number, number];
/** The share of colors that are unlike the two most common ones, light left out of account: ground in shade is still ground. */
function strangers(colors: readonly (readonly number[])[]): number {
  const far = (a: Hue, b: Hue): number => Math.hypot(a[0] - b[0], a[1] - b[1]) / 0.035 + Math.abs(a[2] - b[2]) / 0.3;
  let left = colors.map(([r, g, b]): Hue => { const sum = Math.max(24, r! + g! + b!); return [r! / sum, g! / sum, (r! + g! + b!) / 765]; });
  for (let ground = 0; ground < 2 && left.length; ground += 1) {
    const few = left.filter((_, n) => n % Math.max(1, Math.floor(left.length / 200)) === 0), near = few.map((one) => few.reduce((n, other) => n + Number(far(one, other) < 1), 0)), most = few[near.indexOf(Math.max(...near))]!;
    left = left.filter((one) => far(one, most) >= 1);
  }
  return colors.length ? left.length / colors.length : 0;
}

/** The line it stands on: through the lowest points of its columns, where they lie near the lowest of all. */
function footOf(cover: Uint8Array, width: number): { readonly y: number; readonly left: number; readonly right: number; readonly tilt: number } | null {
  const height = cover.length / width, lowest = new Int32Array(width).fill(-1);
  let top = -1, bottom = -1, left = width, right = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (cover[y * width + x]! >= 128) { if (top < 0) top = y; bottom = y; lowest[x] = y; left = Math.min(left, x); right = Math.max(right, x); }
  if (bottom < 0) return null;
  const near = (by: number): number[] => { const out: number[] = []; for (let x = left; x <= right; x += 1) if (lowest[x]! >= bottom - by) out.push(x); return out; };
  const tall = bottom - top + 1, on = near(Math.max(2, tall * FOOT)), wide = near(Math.max(3, tall * FOOT * 2.5));
  // The slope from the lowest point of one half to that of the other: a round foot is level.
  const mid = (wide[0]! + wide.at(-1)!) / 2, half = (is: (x: number) => boolean): readonly [number, number] => { const mine = wide.filter(is), low = Math.max(...mine.map((x) => lowest[x]!)), at = mine.filter((x) => lowest[x]! >= low - 1); return [at.reduce((sum, x) => sum + x, 0) / at.length, low]; };
  const [x0, y0] = half((x) => x <= mid), [x1, y1] = half((x) => x >= mid);
  return { y: bottom + 1, left: on[0]!, right: on.at(-1)! + 1, tilt: x1 - x0 > (right - left) * 0.2 ? Math.round(Math.atan2(y1 - y0, x1 - x0) * 1800 / Math.PI) / 10 : 0 };
}

/** Each kind of doubt: how large it is before somebody has to look, and from where on the cut cannot be used. Read off 23 real cuts; those that are clean keep a wide distance. */
export const SURE = 0.975;
/** The doubt that a cut found by its colors alone begins with. */
export const BY_COLORS = 0.2;
/** What stands in front of a thing has its foot lower in the picture: past the bottom of the box counts much sooner than past a side. */
const LOWER = 0.025;
const LOOK = { agrees: SURE, past: 0.07, pieces: 3, unsure: 0.02, filled: 0.02, soft: 0.012, empty: 0.13, beside: 0.35, faint: 0.45 }, REFUSE = { unsure: 0.12 };
/** Something between them was not found, as the label of which only the print is there. */
export const isInPieces = ({ pieces }: Pick<CutReport, 'pieces'>): boolean => pieces >= LOOK.pieces;
/** From the first on a box is so empty at one side that only a part of the thing may have been found, or that the box was drawn with much room. Below the second two looks of the free finder part so far that one of them is wrong, and often it is not the one that was taken. */
const MOSTLY_EMPTY = 0.25, PARTED = 0.72;
/** Only eyes can tell whether such a cut is whole: it is looked at, and where nobody looks it is not used. SAM's cut is not doubted for what the free finder saw. */
export const needsEyes = ({ agrees, by, empty }: Pick<CutReport, 'agrees' | 'by' | 'empty'>): boolean => empty.share > MOSTLY_EMPTY || (by !== 'sam' && agrees !== null && agrees < PARTED);
/** What is left to say about a cut once its rim is known to be right. */
export function withRimShared(report: CutReport, thing: string): { readonly report: CutReport; readonly use: 'yes' | 'look' | 'no'; readonly say: readonly string[] } {
  const shared = { ...report, isRimShared: true }, { doubt, say, use } = judged(shared, thing);
  return { report: { ...shared, doubt }, use, say };
}
/** Whether nothing speaks against a cut but that other things lie against it: a landscape or a pattern behind it does that, too. */
export const isOnlyBeside = (report: CutReport): boolean => report.beside > LOOK.beside && judged({ ...report, beside: 0 }, '').use === 'yes';
const OF_RIM = {
  soft: 'A part of its rim fades out: fur or haze on it, or no clear edge there.',
  ragged: 'A long stretch of its outline wavers where the photo shows no clear edge: something may hide it there, as fur hides a foot, or a part of it is missing.',
  bitten: 'At one stretch the photo shows its edge a little outside of the cut: a piece may be bitten off there.',
  short: 'Its outline misses the edge in the photo at many short stretches: it may be ragged.',
  strip: 'At one stretch the cut does not follow an edge in the photo: a strip of the ground or a shadow may have come along there.',
} as const;
/** The sentences in `words` that speak of the rim alone. Once somebody drew that anew none of them counts. */
export const saidOfRim = (words: string): readonly string[] => Object.values(OF_RIM).filter((one) => words.includes(one));
const isOffLine = (rim: RimCheck): Record<'bitten' | 'short' | 'strip', boolean> => ({ bitten: rim.bitten > RIM_DOUBT.bitten, short: rim.short > RIM_DOUBT.short, strip: rim.beyond > RIM_DOUBT.beyond || rim.open > RIM_DOUBT.open });
/** Those of them that say where its line lies; of a new `rim` only what holds for that one, too. */
export const saidOfLine = (words: string, rim?: RimCheck): readonly string[] => { const is = rim && isOffLine(rim); return (['bitten', 'short', 'strip'] as const).filter((one) => words.includes(OF_RIM[one]) && (!is || is[one])).map((one) => OF_RIM[one]); };
const BY_LIGHT = 'for the light in the opening is not that of the ground round it';
/** Whether `words` tell of a pale face that nothing but its light told from the ground. */
export const tellsOfLight = (words: string): boolean => words.includes(BY_LIGHT);
const share = (value: number): string => `${Math.round(value * 100).toString()} %`;

function judged(report: Omit<CutReport, 'doubt'>, thing: string): { readonly doubt: number; readonly use: 'yes' | 'look' | 'no'; readonly say: readonly string[] } {
  const { adrift, agrees, beside, by, cutOff, either, empty, faint, filled, isLeftOut, isRimShared, past, pieces, ragged, refilled, rim, soft, touches, unclear, unclearAt, unsureInside } = report, isOff = isOffLine(rim), say: string[] = [];
  let doubt = by === 'colors' ? BY_COLORS : 0, isBad = false;
  const tell = (by: number, tooMuch: boolean, words: string): void => { doubt += by; isBad ||= tooMuch; say.push(words); };
  if (empty.share > LOOK.empty) tell(empty.share * 2, false, `${share(empty.share)} of the box stays empty at the ${empty.side}: the box has much room there, or only a part of “${thing}” was found. Give a box close around all of it.`);
  if (unsureInside > LOOK.unsure) tell(unsureInside * 3, unsureInside > REFUSE.unsure, `It is half see-through in ${share(unsureInside)} of its inside: glass, or a part that was not told from the ground.`);
  if (filled > LOOK.filled) tell(filled / 2, false, `${share(filled)} of its inside is as pale as the ground and was filled in: see whether there is an opening.`);
  if (soft > LOOK.soft) tell(soft * 5, false, OF_RIM.soft);
  if (ragged >= 1) tell(0.1, false, OF_RIM.ragged);
  if (!isRimShared && isOff.bitten) tell(0.1, false, OF_RIM.bitten);
  if (isOff.short) tell(0.1, false, OF_RIM.short);
  if (!isRimShared && isOff.strip) tell(0.1, false, OF_RIM.strip);
  if (faint > LOOK.faint) tell(0.1, false, 'Its thin parts have nearly the color of the ground: a little of the ground may be left between them, or a part of them may be gone.');
  if (adrift.length) tell(0.1, false, `A piece of it hangs free in an opening, ${adrift.join(' and ')}: the opening may be a pale part of it that was taken for the ground, as a dial or a print, or what holds the piece is missing.`);
  if (isLeftOut) tell(0.1, false, `Something that lies against “${thing}” was left out. If it belongs to it, name it with it.`);
  if (agrees !== null && agrees < LOOK.agrees) tell((1 - agrees) * 1.5, false, `Two looks at it agree on only ${share(agrees)}: something beside it was taken for a part of it, or a part is missing.`);
  if (past.share > (past.side === 'bottom' ? LOWER : LOOK.past)) tell(past.share, false, `It reaches ${share(past.share)} past the ${past.side} of the box: something in front of it or beside it may have come along.`);
  if (isInPieces(report)) tell(0.1, false, `It lies there in ${pieces.toString()} pieces: something between them was not found.`);
  if (touches.length) tell(0.3, false, `It runs into something beside it at the ${touches.join(' and the ')}.`);
  if (beside > LOOK.beside) tell(0.1, false, `Other things lie against ${share(beside)} of its outline: one of them may hide a part of it.`);
  if (unclear) tell(0.1, false, `${unclear === 1 ? 'One place in it has' : `${unclear.toString()} places in it have`} the color of the ground${unclearAt.length ? `, ${unclearAt.join(' and ')}` : ''}: see whether ${unclear === 1 ? 'it is a hole or its' : 'they are holes or its'} own print.`);
  if (refilled.length) tell(0.1, false, `It was open ${refilled.join(' and ')} and is filled there, ${BY_LIGHT}: see whether it is solid.`);
  if (either.length) tell(0.1, false, `It is open ${either.join(' and ')}, and the photo does not show whether that is the ground or a pale face of it, as the floor of a tray: see whether it is solid there.`);
  if (by === 'colors' && !say.length) say.push('It was found by its colors alone.');
  if (cutOff.length) say.push(`The photo ends in the middle of “${thing}” at the ${cutOff.join(' and the ')}: that side may only lie on the edge of a picture.`);
  return { doubt, use: isBad ? 'no' : doubt > 0 ? 'look' : 'yes', say };
}
