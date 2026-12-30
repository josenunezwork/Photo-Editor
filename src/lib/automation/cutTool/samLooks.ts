/**
 * SAM's look at a thing, by its name and by its box, on a Mac that has it. SAM knows what belongs to a thing and what only stands
 * beside it, but draws its line on a coarse grid. So SAM says what the thing is, the photo's own edge says where it ends, and
 * the free finder only says whether an opening shows the ground, and whether it saw the same thing.
 */
import { cut, scaled, sized } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { outlineAtFullSize } from '@/lib/marketplace/outlineAtFullSize';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { openToGround } from '@/lib/selection/openingsByGround';
import { evenOut } from '@/lib/selection/subjectEdge';
import { findNamedThing, readThingName, type WordFinds, type WordOutline } from '@/lib/segmentation/findNamedThing';

import { FINDER_GRID, meant, openIn, roomy, sameAs, type Found } from './found';
import { grown } from './grown';

/** What this computer's SAM answers, null where it is not there or gave none. Its outlines are 0 or 255 and as large as the part. */
export interface SamFinder {
  readonly byName: (part: Pixels, words: string, signal: AbortSignal) => Promise<WordFinds | null>;
  readonly inBox: (part: Pixels, box: Box, signal: AbortSignal) => Promise<WordFinds | null>;
}

/** The part it sees, in pixels of its long side, and the room around the box; and the grid its line is drawn on. */
const SEES = 1008, ROOM = 0.3, GRID = 288;
/** Of its readings of a box the first is its best one and the third the whole thing; the others are parts. */
const WHOLES = [0, 2];
/** Crumbs and pinholes below this share of the thing are SAM's own doubt: a reading full of them is torn. */
const SPECK = 0.003;
/** Half the side of the square in which it is told whether SAM wavers, in pixels of what it sees; the share of rim in there that no plain edge and no thin chain has; and how much of it must be thing. */
const WAVERS = 10, TORN = 0.14, ENOUGH = 0.35;

/** SAM's own score from which two readings alike need no other witness. */
const CERTAIN = 0.97;
/** The share of the rim of a hole at which SAM wavered, from which the free finder decides about it, and the share of a hole's inside that has colors found outside of the thing too, below which it is a part of it; what two outlines differ by all round, in pixels of what SAM sees; how large something must be to count as left out, as a share of the thing; and the shares of its rim that lie against the thing, from which it lies on it, and from which it may hide some of it, and of its foot that stands on the ground. */
const WAVERED = 0.4, NOWHERE = 0.3, SHELL = 5, LEFT_OUT = 0.01, LIES_ON = 0.4, AGAINST = 0.25, STANDS = 0.4;
/** An opening that only the free finder sees lies this near to the outside, as a share of the part: between the links of a chain, not white print far inside. */
const THIN = 0.015;
/** How far from SAM's line the free finder's rim is still the same rim, in pixels of what SAM sees. */
const BAND = 5;
/** Half the width of a bite, in the same pixels; and the share of its open side at which the free finder may go on. */
const BITE = 14, GOES_ON = 0.25;
/** What covers less than this is nothing to the eye, of 255; and the share of the thing below which a loose piece is a bit of the ground. */
const FAINT = 8, BIT = 0.001;
/** The free finder's mean cover, of 255, from which it is sure that a place is thing. */
const SOLID = 200;
/** What it covers less than this is half sure; and half the width of a half-sure band that is no soft edge any more, in cells of its grid. */
const HALF_SURE = 235, PALE = 1.5;

interface Reading { readonly cover: Uint8Array; /** Where SAM wavered. */ readonly torn: Uint8Array; readonly score: number; readonly weight: number; readonly isNamed: boolean }
export interface SamFound extends Found { /** How far SAM's own two ways, or the free finder, say the same. */ readonly agrees: number; /** The free finder saw something with it that SAM did not count to it. */ readonly isLeftOut: boolean }

/** Where in the photo the things stand that the words can mean, in pixels of the photo; none where SAM is silent. */
export async function placesNamed(photo: Pixels, thing: string, sam: SamFinder, signal: AbortSignal): Promise<readonly Box[]> {
  const small = scaled(photo, SEES), named = await findNamedThing(thing, (words) => sam.byName(small, words, signal), { width: small.width, height: small.height, signal });
  return (named?.places ?? []).map(({ box: { bottom, left, right, top } }) => ({ left: Math.floor(left * photo.width), top: Math.floor(top * photo.height), right: Math.ceil(right * photo.width), bottom: Math.ceil(bottom * photo.height) }));
}

/** The thing as SAM sees it, with the finest rim that is to be had; null where SAM is silent. */
export async function samLooks(photo: Pixels, asked: Box, thing: string, sam: SamFinder, find: (part: Pixels, signal: AbortSignal) => Promise<Uint8Array>, signal: AbortSignal, isAgain = false): Promise<SamFound | null> {
  const area = roomy(asked, ROOM, photo), part = cut(photo, area), small = scaled(part, SEES), by = small.width / part.width;
  const box: Box = { left: (asked.left - area.left) * by, top: (asked.top - area.top) * by, right: (asked.right - area.left) * by, bottom: (asked.bottom - area.top) * by };
  const inBox = await sam.inBox(small, box, signal);
  signal.throwIfAborted();
  if (!inBox) return null;
  const read = readThingName(thing), named = read ? await sam.byName(small, read.full, signal) : null;
  signal.throwIfAborted();
  const readings = [...WHOLES.flatMap((n) => inBox.outlines[n] ?? []).map((one) => readingOf(one, small, box, false)), ...(named?.outlines ?? []).map((one) => readingOf(one, small, box, true))].filter((one) => one !== null);
  const best = likeliest(readings);
  if (!best) return null;
  const seen = meant(await find(part, signal), area, asked), free: Found | null = seen && { ...seen, area, grid: FINDER_GRID };
  signal.throwIfAborted();
  const { cover, isLeftOut } = free ? completed(best, readings, nearest(free.cover, part, small), small, /\bwith\b/iu.test(thing)) : { cover: best.cover, isLeftOut: false };
  const whole = meant(coverAt(cover, small, part), area, asked);
  if (!whole) return null;
  const line = outlineAtFullSize({ width: part.width, height: part.height, rgba: part.data }, whole.cover, GRID) ?? whole.cover, own: Found = { area, cover: line, grid: GRID, loose: whole.loose };
  // Its first and its third answer to a box say the same only where it does not waver between a part and the whole.
  const boxed = readings.filter((one) => !one.isNamed), twice = boxed.length === WHOLES.length && boxed.every(({ score }) => score >= CERTAIN) ? sameCover(boxed[0]!.cover, boxed[1]!.cover, small.width) : 0;
  const others = readings.filter((one) => one.isNamed !== best.isNamed).map((one) => sameCover(one.cover, best.cover, small.width));
  return { ...own, grid: FINDER_GRID, cover: drawn(own, free, part, small, asked, isAgain), agrees: Math.max(twice, ...others, free ? sameAs(own, free) : 0), isLeftOut };
}

const coverAt = (cover: Uint8Array, from: Size, to: Size): Uint8Array => { const gray: Pixels = { width: from.width, height: from.height, data: new Uint8ClampedArray(cover.length * 4) }; cover.forEach((value, p) => { gray.data[p * 4 + 3] = value; }); const { data } = sized(gray, to); return Uint8Array.from({ length: to.width * to.height }, (_, p) => data[p * 4 + 3]!); };
const nearest = (cover: Uint8Array, from: Size, to: Size): Uint8Array => Uint8Array.from({ length: to.width * to.height }, (_, p) => cover[Math.floor((Math.floor(p / to.width) + 0.5) * from.height / to.height) * from.width + Math.floor((p % to.width + 0.5) * from.width / to.width)]!);

/**
 * Where SAM's readings are of one mind they stand, but what a jar holds belongs to it. A hole that another reading does not have, or at which SAM wavered, is open
 * only when it shows the ground and the free finder sees it too: the wax belongs to its glass. Something the free finder saw
 * and SAM left out comes along where SAM wavered, or where the words ask for it (`takesWith`: "the table with what lies on
 * it") and it lies on the thing and does not stand in front of it. Else it stays out, and somebody should look.
 */
function completed(best: Reading, readings: readonly Reading[], free: Uint8Array, photo: Pixels, takesWith: boolean): { readonly cover: Uint8Array; readonly isLeftOut: boolean } {
  const { height, width } = photo, wavering = grown(best.torn, width, height, SHELL * 2), cover = withoutBites(best.cover, free, width, height), solid = (one: Uint8Array): Uint8Array => one.map((value) => Number(value >= 128)), area = solid(cover).reduce((n, value) => n + value, 0);
  const near = grown(solid(cover), width, height, SHELL), left = labelComponents(free.map((value, p) => Number(value >= 128 && !near[p])), width, height);
  const stayedOut = new Set<number>();
  for (const { id, pixels } of left.components) {
    if (pixels < area * LEFT_OUT) continue;
    let wavers = 0, rim = 0, beside = 0, columns = 0, stands = 0;
    for (let p = 0; p < cover.length; p += 1) if (left.labels[p] === id) {
      for (const by of [1, -1, width, -width]) if (left.labels[p + by] !== id) { const isBeside = near[p + by] === 1; rim += 1; beside += Number(isBeside); wavers += wavering[p]!; if (by === width) { columns += 1; stands += Number(!isBeside); } }
    }
    if (wavers > rim * WAVERED || (takesWith && beside > rim * LIES_ON && stands < columns * STANDS)) { const its = grown(Uint8Array.from(left.labels, (one) => Number(one === id)), width, height, SHELL + 1); for (let p = 0; p < cover.length; p += 1) if (its[p] && free[p]! >= 128) cover[p] = 255; } else if (beside > rim * AGAINST) stayedOut.add(id);
  }
  const holes = labelComponents(solid(cover).map((value) => 1 - value), width, height, 4), outside = new Set(holes.components.filter(({ touchesFrame }) => touchesFrame).map(({ id }) => id)), isGround = groundColors(photo, (p) => !near[p] && outside.has(holes.labels[p]!)), others = readings.filter((one) => one !== best), said = new Map(holes.components.filter(({ touchesFrame }) => !touchesFrame).map(({ id }) => [id, { all: 0, free: 0, ground: 0, rim: 0, wavers: 0, others: others.map(() => 0) }]));
  holes.labels.forEach((id, p) => { const sums = said.get(id); if (sums) { sums.all += 1; sums.free += Number(free[p]! >= 128); sums.ground += Number(isGround(p)); if (near[p]) { sums.rim += 1; sums.wavers += wavering[p]!; } others.forEach((one, n) => { sums.others[n]! += Number(one.cover[p]! >= 128); }); } });
  const closed = new Set([...said].filter(([, { all, free: byFree, ground, others: by, rim, wavers }]) => ground < all * NOWHERE || ((wavers > rim * WAVERED || by.some((n) => n > all / 2)) && (byFree > all / 2 || ground < all / 2))).map(([id]) => id));
  for (let p = 0; p < cover.length; p += 1) if (closed.has(holes.labels[p]!)) cover[p] = 255;
  // What lay in a hole that is closed now came along after all.
  return { cover, isLeftOut: left.labels.some((id, p) => stayedOut.has(id) && !cover[p]) };
}

/** A narrow bite in its rim that the free finder does not see is SAM's own: print that runs up to the edge, a glare on a bottle. Where the free finder goes on beyond it, something stands in front there. */
function withoutBites(cover: Uint8Array, free: Uint8Array, width: number, height: number): Uint8Array {
  const shut = grown(Uint8Array.from(grown(cover.map((value) => Number(value >= 128)), width, height, BITE), (value) => 1 - value), width, height, BITE), sees = (p: number): boolean => free[p]! >= 128 && cover[p]! < 128;
  const { components, labels } = labelComponents(cover.map((_, p) => Number(!shut[p] && sees(p))), width, height), rim = new Uint32Array(components.length + 1), goesOn = new Uint32Array(components.length + 1);
  labels.forEach((id, p) => { if (id) for (const by of [1, -1, width, -width]) if (labels[p + by] !== id && !(cover[p + by]! >= 128)) { rim[id]! += 1; goesOn[id]! += Number(sees(p + by)); } });
  return cover.map((value, p) => { const id = labels[p]!; return id && goesOn[id]! <= rim[id]! * GOES_ON ? 255 : value; });
}

/** Whether a pixel has a color that lies outside of the thing as well. What shows through a handle does; the powder in a jar does not. */
function groundColors({ data }: Pixels, isOutside: (p: number) => boolean): (p: number) => boolean {
  const seen = new Uint8Array(4096), step = (p: number, c: number): number => data[p * 4 + c]! >> 4;
  for (let p = 0; p < data.length / 4; p += 1) if (isOutside(p)) seen[step(p, 0) * 256 + step(p, 1) * 16 + step(p, 2)] = 1;
  const wide = seen.slice();
  // One step to each side as well: there it lies in a little more shade.
  for (let k = 0; k < 4096; k += 1) if (seen[k]) for (let r = -1; r <= 1; r += 1) for (let g = -1; g <= 1; g += 1) for (let b = -1; b <= 1; b += 1) { const [x, y, z] = [(k >> 8) + r, ((k >> 4) & 15) + g, (k & 15) + b]; if (Math.min(x, y, z) >= 0 && Math.max(x, y, z) < 16) wide[x * 256 + y * 16 + z] = 1; }
  return (p) => wide[step(p, 0) * 256 + step(p, 1) * 16 + step(p, 2)] === 1;
}

/** One reading, whole again where it is torn, and what it is worth: SAM's own score, less for a torn one and for one that does not fill the box. */
function readingOf({ alpha, score }: WordOutline, photo: Pixels, box: Box, isNamed: boolean): Reading | null {
  const { height, width } = photo, { mended, torn } = whereTorn(alpha, width, height), on = mended.map((value) => Number(value >= 128)), parts = labelComponents(on, width, height), largest = parts.components.reduce((most, { pixels }) => Math.max(most, pixels), 0);
  if (largest < 24) return null;
  const crumbs = new Set(parts.components.filter(({ pixels }) => pixels < largest * SPECK).map(({ id }) => id)), holes = labelComponents(on.map((value) => 1 - value), width, height, 4), pin = new Set(holes.components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels < largest * SPECK).map(({ id }) => id));
  const cover = mended.map((_, p) => ((on[p] ? !crumbs.has(parts.labels[p]!) : pin.has(holes.labels[p]!)) ? 255 : 0));
  const { bottom, left, right, top } = rimOf(cover, width), crumbled = 1 - Math.min(1, rimOf(cover, width).length / Math.max(1, rimOf(alpha, width).length));
  const both = Math.max(0, Math.min(right, box.right) - Math.max(left, box.left)) * Math.max(0, Math.min(bottom, box.bottom) - Math.max(top, box.top)), fits = both / ((right - left) * (bottom - top) + (box.right - box.left) * (box.bottom - box.top) - both);
  return fits > 0 ? { cover, isNamed, score, torn, weight: score * (1 - crumbled / 2) * (0.4 + 0.6 * fits) } : null;
}
/** Where SAM wavers its outline is all crumbs: there a place is thing when enough of what is round it is. */
function whereTorn(alpha: Uint8Array, width: number, height: number): { readonly mended: Uint8Array; readonly torn: Uint8Array } {
  const n = width * height, rim = new Float32Array(n), on = Float32Array.from(alpha, (value) => Number(value >= 128));
  for (let p = 0; p < n; p += 1) if (on[p] && ((p % width && !on[p - 1]) || (p % width < width - 1 && !on[p + 1]) || (p >= width && !on[p - width]) || (p < n - width && !on[p + width]))) rim[p] = 1;
  const crumbs = evenOut(rim, width, height, WAVERS), much = evenOut(on, width, height, WAVERS);
  const torn = Uint8Array.from(crumbs, (value) => Number(value > TORN));
  return { torn, mended: alpha.map((value, p) => (torn[p] ? (much[p]! >= ENOUGH ? 255 : 0) : value)) };
}
function rimOf(cover: Uint8Array, width: number): Box & { readonly length: number } {
  let length = 0, left = width, top = cover.length / width, right = 0, bottom = 0;
  for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= 128) {
    const x = p % width, y = Math.floor(p / width);
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
    if ((x > 0 && cover[p - 1]! < 128) || (x < width - 1 && cover[p + 1]! < 128) || (cover[p - width] ?? 255) < 128 || (cover[p + width] ?? 255) < 128) length += 1;
  }
  return { left, top, right, bottom, length };
}
/** The one with the most weight that the others bear out. */
function likeliest(all: readonly Reading[]): Reading | null {
  const said = all.map((one) => { let sum = 0, weight = 0; for (const other of all) if (other !== one) { sum += other.weight * overlap(one.cover, other.cover); weight += other.weight; } return one.weight * (0.6 + 0.4 * (weight ? sum / weight : 1)); }), most = Math.max(...said);
  return all[said.indexOf(most)] ?? null;
}
function overlap(one: Uint8Array, other: Uint8Array): number {
  let both = 0, either = 0;
  for (let p = 0; p < one.length; p += 1) { if (one[p] && other[p]) both += 1; if (one[p] || other[p]) either += 1; }
  return either ? both / either : 0;
}
function sameCover(one: Uint8Array, other: Uint8Array, width: number): number {
  const area: Box = { left: 0, top: 0, right: width, bottom: one.length / width };
  return sameAs({ area, cover: one, grid: GRID, loose: 0 }, { area, cover: other, grid: GRID, loose: 0 });
}

/** SAM's thing with the openings in which the free finder sees the ground, and the free finder's rim where that is the same rim. */
function drawn({ area, cover: line }: Found, free: Found | null, part: Pixels, small: Pixels, asked: Box, isAgain: boolean): Uint8Array {
  if (!free) return line;
  const { height, width } = part, cover = line.slice(), near = grown(cover.map((value) => Number(value < 128)), width, height, Math.ceil(THIN * Math.max(width, height))), open = openIn(free, part, area, asked).map((value, p) => value & near[p]!), beside = grown(open, width, height, 2);
  for (let p = 0; p < cover.length; p += 1) if (beside[p]) cover[p] = Math.min(cover[p]!, free.cover[p]!);
  const best = withFreeRim(line, cover, free.cover, width, height, Math.ceil(BAND * width / small.width), isAgain ? paleOf(free.cover, width, height) : null);
  // A strand that hangs on nothing is a bit of the old ground.
  const pieces = labelComponents(best.map((value) => Number(value > FAINT)), width, height), most = pieces.components.reduce((n, { pixels }) => Math.max(n, pixels), 0), bits = new Set(pieces.components.filter(({ pixels }) => pixels < most * BIT).map(({ id }) => id));
  const whole = best.map((value, p) => (value <= FAINT || bits.has(pieces.labels[p]!) ? 0 : value));
  // A hole that SAM filled, as the one in the handle of a flask. White print on white has the ground's color too: there the free finder is sure of the thing, and it stays.
  const opened = openToGround(whole, part, nearest(whole, part, small).map((value) => Number(value >= 128)), small, { x: 0, y: 0, w: small.width, h: small.height }), holes = labelComponents(whole.map((value, p) => Number(value >= 128 && opened[p]! < 128)), width, height), sure = new Float64Array(holes.components.length + 1);
  whole.forEach((_, p) => { sure[holes.labels[p]!]! += free.cover[p]!; });
  const solid = new Set(holes.components.filter(({ id, pixels }) => sure[id]! > pixels * SOLID).map(({ id }) => id)), stays = grown(Uint8Array.from(holes.labels, (id) => Number(solid.has(id))), width, height, 2);
  return whole.map((value, p) => (stays[p] ? value : opened[p]!));
}

/** Where the free finder is half sure over more than its own soft step, it draws no rim: a cut that was refused would keep its see-through band. */
function paleOf(free: Uint8Array, width: number, height: number): Uint8Array {
  return grown(free.map((value) => Number(value <= FAINT * 3 || value >= HALF_SURE)), width, height, Math.ceil(PALE * Math.max(width, height) / FINDER_GRID)).map((value) => 1 - value);
}

/**
 * The free finder draws on a grid four times as fine as SAM's: along SAM's line its rim is the better one, hair and links and all. That
 * holds only where it ends within the band as SAM does. Where it goes on past it, into the tray under the candle, or
 * has nothing yet inside of it, as in white on white, it tells of another edge, and SAM's own stays.
 */
function withFreeRim(line: Uint8Array, own: Uint8Array, free: Uint8Array, width: number, height: number, band: number, pale: Uint8Array | null): Uint8Array {
  const on = line.map((value) => Number(value >= 128)), off = on.map((value) => 1 - value), out = grown(on, width, height, band), into = grown(off, width, height, band), farOut = grown(on, width, height, band + 2), farInto = grown(off, width, height, band + 2);
  const other = on.map((_, p) => Number(pale?.[p] === 1 || (farOut[p] && !out[p] && free[p]! >= 128) || (farInto[p] && !into[p] && free[p]! < 128))), doubt = evenOut(Float32Array.from(grown(other, width, height, band * 2)), width, height, band);
  return own.map((value, p) => (out[p] && into[p] ? Math.round(value * doubt[p]! + free[p]! * (1 - doubt[p]!)) : value));
}
