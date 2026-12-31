/**
 * The last check of a free cut before Ask uses it, by the photo and not by the finder: whether its line is chewed (roughLine.ts). It changes
 * nothing: what it finds it names, with its place.
 */
import { boxOf, scaledPart } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import type { CutThing } from './cutOut';
import { roughLine, ROUGH_EDGE } from './roughLine';
import { alphaIn, shrunk } from './small';

/** The room round the cut in which an edge of the photo is looked for. */
const ROOM = 0.12, ROOM_LEAST = 8;
/** A line is chewed when it wavers so far at its worst stretch, in pixels of a copy of 1200, and over so much of it, with the photo's own edge beside so much of that stretch. */
const CHEWED = 0.55, OVER = 0.013, BESIDE = 0.1;

/** What speaks against a cut, and where, for the person; empty for a clean one. */
export function sureCut({ one, photo }: { readonly photo: Pixels; readonly one: Pick<CutThing, 'left' | 'pixels' | 'thing' | 'top'> }): string {
  const { pixels } = one, room = Math.round(Math.max(pixels.width, pixels.height) * ROOM) + ROOM_LEAST, area: Box = { left: Math.max(0, one.left - room), top: Math.max(0, one.top - room), right: Math.min(photo.width, one.left + pixels.width + room), bottom: Math.min(photo.height, one.top + pixels.height + room) };
  const small = scaledPart(photo, area, ROUGH_EDGE), { height, width } = small, cover = shrunk(alphaIn(one, area), { width: area.right - area.left, height: area.bottom - area.top }, ROUGH_EDGE), { at, beside, wavers, worst } = roughLine(small, cover);
  return worst > CHEWED && wavers > OVER && beside > BESIDE ? `the edge of ${one.thing} is ragged ${sideOf(at.x * width, at.y * height, boxOf(cover, width))}, and the photo shows no edge there` : '';
}

/** In words, seen from the middle of the thing. */
function sideOf(x: number, y: number, box: Box | null): string {
  if (!box) return 'at one place';
  const u = (x - box.left) / (box.right - box.left), v = (y - box.top) / (box.bottom - box.top), up = v < 0.3 ? 'top' : v > 0.7 ? 'bottom' : '', across = u < 0.3 ? 'left' : u > 0.7 ? 'right' : '';
  return `at the ${[up, across].filter(Boolean).join(' ') || 'middle'}`;
}
