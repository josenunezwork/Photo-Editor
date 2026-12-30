/**
 * The last check of a free cut before Ask uses it, by the photo and not by the finder: where the even ground really ends (groundEnd.ts), and
 * whether its line is chewed (roughLine.ts). What it finds it mends; what is left it names with its place.
 */
import { boxOf, cut, cutCover, scaled } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { cutoutEdgeTiles } from '@/lib/selection/cutoutEdgeColor';

import { lineOnWhite } from './cleanEdge';
import { lookAtPlaces, type CutEye, type Place } from './cutEye';
import type { CutThing } from './cutOut';
import { groundEnd } from './groundEnd';
import { grown } from './grown';
import { mendCut } from './mendCut';
import { roughLine, ROUGH_EDGE } from './roughLine';

type Laid = Pick<CutThing, 'left' | 'pixels' | 'thing' | 'top'>;
export interface SureAsk { readonly photo: Pixels; readonly one: Laid; /** Without it nobody is asked whether a place in the cut is ground, and each stays as it is. */ readonly eye?: CutEye | null }
export interface SureCut extends Pick<Laid, 'left' | 'pixels' | 'top'> { /** What speaks against its edge and could not be mended, and where, for the person; empty for a clean one. */ readonly fault: string; readonly isMended: boolean }

/** The copy in which places are looked for, and the room round the cut in which its ground is read. */
const COPY = 1000, ROOM = 0.12, ROOM_LEAST = 8;
/** The grid on which the line of a mended place is drawn anew, and how far round that place, in cells of the copy. */
const GRID = 700, ROUND = 5;
/** So much of what a mend brings may be ground. */
const BROUGHT = 0.15;
/** A line is chewed when it wavers so far at its worst stretch, in pixels of a copy of 1200, and over so much of it, with the photo's own edge beside so much of that stretch. */
const CHEWED = 0.55, OVER = 0.013, BESIDE = 0.1;

export async function sureCut({ eye, one, photo }: SureAsk, signal: AbortSignal): Promise<SureCut> {
  const { pixels } = one, room = Math.round(Math.max(pixels.width, pixels.height) * ROOM) + ROOM_LEAST, area: Box = { left: Math.max(0, one.left - room), top: Math.max(0, one.top - room), right: Math.min(photo.width, one.left + pixels.width + room), bottom: Math.min(photo.height, one.top + pixels.height + room) };
  const part = cut(photo, area), before = new Uint8Array(part.width * part.height);
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) before[(y + one.top - area.top) * part.width + x + one.left - area.left] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  const small = scaled(part, COPY), cover = shrunk(before, part, COPY), found = groundEnd(small, cover), places: Place[] = eye ? [...found.ground, ...found.inside].map((cells) => ({ cells, share: 0, step: 0 })) : [];
  const said = places.length && eye ? await lookAtPlaces(small, cover, one.thing, places, eye, signal) : [];
  signal.throwIfAborted();
  const isSeen = (_: unknown, n: number): boolean => said[n] === true, open = found.ground.filter(isSeen), shut = places.filter((place, n) => n >= found.ground.length && isSeen(place, n))[0];
  // Each part alone first: one that brings ground along is let be.
  const fill = found.eaten.filter((cells) => isClean(cells)), isMended = fill.length + open.length > 0, after = isMended ? mended(part, before, small, fill, open) : before, box = isMended ? boxOf(after, part.width, 1) : null;
  const { at, beside, wavers, worst } = roughLine(scaled(part, ROUGH_EDGE), shrunk(after, part, ROUGH_EDGE)), isChewed = worst > CHEWED && wavers > OVER && beside > BESIDE, where = (spot: { readonly x: number; readonly y: number }): string => sideOf(spot, boxOf(cover, small.width), small);
  // Its colors run into those of the thing: opened by them it would be bitten into. It is only told.
  const fault = isChewed ? `the edge of ${one.thing} is ragged ${where(at)}, and the photo shows no edge there` : shut ? `the old background still shows through an opening of ${one.thing} ${where(middleOf(shut.cells, small))}` : '';
  function isClean(cells: readonly number[]): boolean {
    const now = shrunk(mended(part, before, small, [cells], []), part, COPY);
    let came = 0, ground = 0;
    now.forEach((value, p) => { if (value >= 128 && cover[p]! < 128) { came += 1; ground += found.isGround[p]!; } });
    return came > 0 && ground <= came * BROUGHT;
  }
  if (!box) return { left: one.left, top: one.top, pixels, fault, isMended: false };
  const clean = cut(photo, area);
  for (const { pixels: tile, rect } of cutoutEdgeTiles({ width: part.width, height: part.height, rgba: new Uint8Array(clean.data), kept: after })) for (let y = 0; y < rect.h; y += 1) clean.data.set(tile.subarray(y * rect.w * 4, (y + 1) * rect.w * 4), ((rect.y + y) * part.width + rect.x) * 4);
  const out = cut(clean, box), alpha = cutCover(after, part.width, box);
  for (let p = 0; p < alpha.length; p += 1) out.data[p * 4 + 3] = Math.round(out.data[p * 4 + 3]! * alpha[p]! / 255);
  return { left: area.left + box.left, top: area.top + box.top, pixels: out, fault, isMended: true };
}


/** The mended places with a line of their own at full size; everywhere else the cut as it was. */
function mended(part: Pixels, before: Uint8Array, small: Size, fill: readonly (readonly number[])[], open: readonly (readonly number[])[]): Uint8Array {
  const rough = mendCut(part, before, small, { fill, open }), line = lineOnWhite(part, rough, GRID) ?? rough, near = new Uint8Array(small.width * small.height);
  for (const cells of [...fill, ...open]) for (const p of cells) near[p] = 1;
  const round = grown(near, small.width, small.height, ROUND);
  return rough.map((value, p) => { const x = p % part.width, y = (p - x) / part.width; return round[Math.min(small.height - 1, Math.floor(y * small.height / part.height)) * small.width + Math.min(small.width - 1, Math.floor(x * small.width / part.width))] ? line[p]! : value; });
}

function shrunk(cover: Uint8Array, { height, width }: Size, edge: number): Uint8Array {
  const gray: Pixels = { width, height, data: new Uint8ClampedArray(cover.length * 4) };
  cover.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
  const { data } = scaled(gray, edge);
  return Uint8Array.from({ length: data.length / 4 }, (_, p) => data[p * 4 + 3]!);
}

const middleOf = (cells: readonly number[], { height, width }: Size): { readonly x: number; readonly y: number } => ({ x: cells.reduce((sum, p) => sum + p % width, 0) / cells.length / width, y: cells.reduce((sum, p) => sum + Math.floor(p / width), 0) / cells.length / height });

/** In words, seen from the middle of the thing. */
function sideOf({ x, y }: { readonly x: number; readonly y: number }, box: Box | null, { height, width }: Size): string {
  if (!box) return 'at one place';
  const u = (x * width - box.left) / (box.right - box.left), v = (y * height - box.top) / (box.bottom - box.top), up = v < 0.3 ? 'top' : v > 0.7 ? 'bottom' : '', across = u < 0.3 ? 'left' : u > 0.7 ? 'right' : '';
  return `at the ${[up, across].filter(Boolean).join(' ') || 'middle'}`;
}
