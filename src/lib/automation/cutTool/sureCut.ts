/**
 * The last check of a free cut before Ask uses it, by the photo and not by the finder: whether its line is chewed (roughLine.ts), and whether
 * old ground still shows through an opening (shutIn.ts). It changes nothing: what it finds it names, with its place.
 */
import { boxOf, cut, scaled } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

import { lookAtPlaces, type CutEye } from './cutEye';
import type { CutThing } from './cutOut';
import { roughLine, ROUGH_EDGE } from './roughLine';
import { shutIn } from './shutIn';

export interface SureAsk { readonly photo: Pixels; readonly one: Pick<CutThing, 'left' | 'pixels' | 'thing' | 'top'>; /** Without it nobody is asked about an opening, and none is named. */ readonly eye?: CutEye | null }

/** The copy in which openings are looked for, and the room round the cut in which its ground is read. */
const COPY = 1000, ROOM = 0.12, ROOM_LEAST = 8;
/** A line is chewed when it wavers so far at its worst stretch, in pixels of a copy of 1200, and over so much of it, with the photo's own edge beside so much of that stretch. */
const CHEWED = 0.55, OVER = 0.013, BESIDE = 0.1;

/** What speaks against a cut, and where, for the person; empty for a clean one. */
export async function sureCut({ eye, one, photo }: SureAsk, signal: AbortSignal): Promise<string> {
  const { pixels } = one, room = Math.round(Math.max(pixels.width, pixels.height) * ROOM) + ROOM_LEAST, area: Box = { left: Math.max(0, one.left - room), top: Math.max(0, one.top - room), right: Math.min(photo.width, one.left + pixels.width + room), bottom: Math.min(photo.height, one.top + pixels.height + room) };
  const part = cut(photo, area), whole = new Uint8Array(part.width * part.height);
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) whole[(y + one.top - area.top) * part.width + x + one.left - area.left] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  const { at, beside, wavers, worst } = roughLine(scaled(part, ROUGH_EDGE), shrunk(whole, part, ROUGH_EDGE)), small = scaled(part, COPY), cover = shrunk(whole, part, COPY), where = (x: number, y: number): string => sideOf(x * small.width, y * small.height, boxOf(cover, small.width));
  if (worst > CHEWED && wavers > OVER && beside > BESIDE) return `the edge of ${one.thing} is ragged ${where(at.x, at.y)}, and the photo shows no edge there`;
  const places = eye ? shutIn(small, cover) : [], said = places.length && eye ? await lookAtPlaces(small, cover, one.thing, places.map((cells) => ({ cells, share: 0, step: 0 })), eye, signal) : [], seen = places.find((_, n) => said[n] === true);
  signal.throwIfAborted();
  if (!seen) return '';
  const mean = (of: (p: number) => number): number => seen.reduce((sum, p) => sum + of(p), 0) / seen.length;
  return `the old background still shows through an opening of ${one.thing} ${where(mean((p) => p % small.width) / small.width, mean((p) => Math.floor(p / small.width)) / small.height)}`;
}

function shrunk(cover: Uint8Array, { height, width }: Size, edge: number): Uint8Array {
  const gray: Pixels = { width, height, data: new Uint8ClampedArray(cover.length * 4) };
  cover.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
  const { data } = scaled(gray, edge);
  return Uint8Array.from({ length: data.length / 4 }, (_, p) => data[p * 4 + 3]!);
}

/** In words, seen from the middle of the thing. */
function sideOf(x: number, y: number, box: Box | null): string {
  if (!box) return 'at one place';
  const u = (x - box.left) / (box.right - box.left), v = (y - box.top) / (box.bottom - box.top), up = v < 0.3 ? 'top' : v > 0.7 ? 'bottom' : '', across = u < 0.3 ? 'left' : u > 0.7 ? 'right' : '';
  return `at the ${[up, across].filter(Boolean).join(' ') || 'middle'}`;
}
