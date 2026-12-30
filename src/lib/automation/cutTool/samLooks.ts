/**
 * SAM's look at a thing, by its name and by its box, on a Mac that has it. SAM knows what belongs to a thing and what only stands
 * beside it, but draws its line on a coarse grid. So SAM says what the thing is, the photo's own edge says where it ends, and
 * the free finder only says whether an opening shows the ground, and whether it saw the same thing.
 */
import { cut, scaled, sized } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { outlineAtFullSize } from '@/lib/marketplace/outlineAtFullSize';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { closeFinderHoles } from '@/lib/selection/finderHoles';
import { settleStrands } from '@/lib/selection/strandEdge';
import { evenOut, settleSubjectEdge } from '@/lib/selection/subjectEdge';
import { fitSubjectOutline } from '@/lib/selection/subjectOutline';
import { readThingName, type WordFinds, type WordOutline } from '@/lib/segmentation/findNamedThing';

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
/** The line the edge is drawn along is evened out on a grid of this side, and runs along a change of color this faint, as for every found thing (subjectFinish.ts). */
const LINE_SIDE = 360, FAINT_EDGE = 4;
/** Half the side of the square in which it is told whether SAM wavers, in pixels of what it sees; the share of rim in there that no plain edge and no thin chain has; and how much of it must be thing. */
const WAVERS = 10, TORN = 0.14, ENOUGH = 0.35;

interface Reading { readonly cover: Uint8Array; readonly weight: number; readonly isNamed: boolean }
export interface SamFound extends Found { /** How far SAM's own two ways, or the free finder, say the same. */ readonly agrees: number }

/** The thing as SAM sees it, with the finest rim that is to be had; null where SAM is silent. */
export async function samLooks(photo: Pixels, asked: Box, thing: string, sam: SamFinder, find: (part: Pixels, signal: AbortSignal) => Promise<Uint8Array>, signal: AbortSignal): Promise<SamFound | null> {
  const area = roomy(asked, ROOM, photo), part = cut(photo, area), small = scaled(part, SEES), by = small.width / part.width;
  const box: Box = { left: (asked.left - area.left) * by, top: (asked.top - area.top) * by, right: (asked.right - area.left) * by, bottom: (asked.bottom - area.top) * by };
  const inBox = await sam.inBox(small, box, signal);
  signal.throwIfAborted();
  if (!inBox) return null;
  const words = readThingName(thing)?.full, named = words ? await sam.byName(small, words, signal) : null;
  signal.throwIfAborted();
  const readings = [...WHOLES.flatMap((n) => inBox.outlines[n] ?? []).map((one) => readingOf(one, small, box, false)), ...(named?.outlines ?? []).map((one) => readingOf(one, small, box, true))].filter((one) => one !== null);
  const best = likeliest(readings);
  if (!best) return null;
  const large = (cover: Uint8Array): Uint8Array => { const gray: Pixels = { width: small.width, height: small.height, data: new Uint8ClampedArray(cover.length * 4) }; cover.forEach((value, p) => { gray.data[p * 4 + 3] = value; }); const { data } = sized(gray, part); return Uint8Array.from({ length: part.width * part.height }, (_, p) => data[p * 4 + 3]!); };
  const whole = meant(large(best.cover), area, asked);
  if (!whole) return null;
  const line = outlineAtFullSize({ width: part.width, height: part.height, rgba: part.data }, whole.cover, GRID) ?? whole.cover, own: Found = { area, cover: line, grid: GRID, loose: whole.loose };
  const seen = meant(await find(part, signal), area, asked);
  signal.throwIfAborted();
  const free: Found | null = seen && { ...seen, area, grid: FINDER_GRID }, others = readings.filter((one) => one.isNamed !== best.isNamed).map((one) => sameCover(one.cover, best.cover, small.width));
  return { ...own, grid: FINDER_GRID, cover: await drawn(own, free, part, small, asked), agrees: Math.max(0, ...others, free ? sameAs(own, free) : 0) };
}

/** One reading, whole again where it is torn, and what it is worth: SAM's own score, less for a torn one and for one that does not fill the box. */
function readingOf({ alpha, score }: WordOutline, photo: Pixels, box: Box, isNamed: boolean): Reading | null {
  const { height, width } = photo, mended = whereTorn(alpha, width, height), on = mended.map((value) => Number(value >= 128)), parts = labelComponents(on, width, height), largest = parts.components.reduce((most, { pixels }) => Math.max(most, pixels), 0);
  if (largest < 24) return null;
  const crumbs = new Set(parts.components.filter(({ pixels }) => pixels < largest * SPECK).map(({ id }) => id)), holes = labelComponents(on.map((value) => 1 - value), width, height, 4), pin = new Set(holes.components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels < largest * SPECK).map(({ id }) => id));
  // What a thing holds, the wax in its glass, belongs to it: only a hole that shows the ground stays open.
  const cover = closeFinderHoles({ width, height, alpha: mended.map((_, p) => (on[p] ? !crumbs.has(parts.labels[p]!) : pin.has(holes.labels[p]!)) ? 255 : 0) }, photo).alpha;
  const { bottom, left, right, top } = rimOf(cover, width), torn = 1 - Math.min(1, rimOf(cover, width).length / Math.max(1, rimOf(alpha, width).length));
  const both = Math.max(0, Math.min(right, box.right) - Math.max(left, box.left)) * Math.max(0, Math.min(bottom, box.bottom) - Math.max(top, box.top)), fits = both / ((right - left) * (bottom - top) + (box.right - box.left) * (box.bottom - box.top) - both);
  return fits > 0 ? { cover, isNamed, weight: score * (1 - torn / 2) * (0.4 + 0.6 * fits) } : null;
}
/** Where SAM wavers its outline is all crumbs: there a place is thing when enough of what is round it is. */
function whereTorn(alpha: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height, rim = new Float32Array(n), on = Float32Array.from(alpha, (value) => Number(value >= 128));
  for (let p = 0; p < n; p += 1) if (on[p] && ((p % width && !on[p - 1]) || (p % width < width - 1 && !on[p + 1]) || (p >= width && !on[p - width]) || (p < n - width && !on[p + width]))) rim[p] = 1;
  const crumbs = evenOut(rim, width, height, WAVERS), much = evenOut(on, width, height, WAVERS);
  return alpha.map((value, p) => (crumbs[p]! > TORN ? (much[p]! >= ENOUGH ? 255 : 0) : value));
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

/** SAM's thing with the openings in which the free finder sees the ground, and its edge drawn anew by the app's own hand for found things: smooth where it is smooth, strand by strand where it is hair. */
async function drawn({ area, cover: line }: Found, free: Found | null, part: Pixels, small: Pixels, asked: Box): Promise<Uint8Array> {
  const { data, height, width } = part, photo = { width, height, data }, cover = line.slice();
  if (free) { const open = openIn(free, part, area, asked), beside = grown(open, width, height, 2); for (let p = 0; p < cover.length; p += 1) if (beside[p]) cover[p] = Math.min(cover[p]!, free.cover[p]!); }
  const by = Math.min(1, LINE_SIDE / Math.max(width, height)), w = Math.max(1, Math.round(width * by)), h = Math.max(1, Math.round(height * by));
  const seed = Uint8Array.from({ length: w * h }, (_, i) => (cover[Math.floor((Math.floor(i / w) + 0.5) * height / h) * width + Math.floor((i % w + 0.5) * width / w)]! >= 128 ? 255 : 0));
  return settleStrands(settleSubjectEdge(cover, photo, { width: small.width, height: small.height, data: fitSubjectOutline(seed, w, h, small, FAINT_EDGE) }, false, true), photo);
}
