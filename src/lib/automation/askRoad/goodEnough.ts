/**
 * A refused cut, looked at once more as whoever sells the thing would: the strict look before (cutTool/cutEye.ts) says no for the last
 * finger's breadth of a cord, and what its writer drew by eye in its place was worse in nearly every case.
 */
import { cut, whole } from '@/lib/automation/askChain/picture';
import { roomy, view } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

import { askTwice, type Nearly, type Thing, type ToolPorts } from './contract';
import { withoutCrumbs, withoutHoles } from './withoutHoles';

export const GOOD_ENOUGH_PAGE = `A program cut one thing out of a photo. Somebody strict found a flaw in it. You decide, as a good product photographer would, whether it can go up in the shop today as it is. The first picture is the photo there, the second the thing alone, on an even ground of one color that is not in the thing.

Hold the second against the first, all the way round the thing and into every opening.
"holes": the even ground shows inside the thing where the photo shows the thing itself: in print, in pale or shiny parts, in cloth.
"lost": a part of the thing is not there. Say which, and how much of the whole thing it is.
"stuck": something that is not the thing came along: a rest of the old ground, a piece of another thing, a hand. Say where.
"edge": how its outline runs: clean, or chewed, stepped, wavy where the thing itself is smooth.

"grade":
- "good": nobody who buys it would see a flaw.
- "small": it is the whole thing for whoever buys it, with a clean outline, and only something small at its end or side is amiss: the last piece of a cord, the tip of a lace, a speck or a thin sliver.
- "bad": holes in it, a part missing that makes it what it is, a bite, a chewed outline, a rest of the ground or of another thing that one sees at a glance, or not the thing they asked for.
In doubt it is "bad".

Answer with one JSON object and nothing else, in this order:
{"holes": "…", "lost": "…", "stuck": "…", "edge": "…", "grade": "good", "small" or "bad", "tell": "for the person: what is amiss and where, one short plain sentence, empty when it is good"}`;

export interface Grade { readonly grade: 'good' | 'small' | 'bad'; readonly tell: string }
export function readGrade(answer: string): Grade | null {
  let raw: unknown;
  try { raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  if (!isRecord(raw) || (raw.grade !== 'good' && raw.grade !== 'small' && raw.grade !== 'bad')) return null;
  return { grade: raw.grade, tell: typeof raw.tell === 'string' ? raw.tell.trim().slice(0, 200) : '' };
}

/** Grounds that no thing has all over; the one farthest from its colors is taken, so that a hole or a rest shows. */
const GROUNDS = [[214, 72, 170], [60, 170, 90], [70, 110, 214]] as const, EDGE = 900;
function onGround({ data, height, width }: Pixels): Pixels {
  const near = GROUNDS.map(([r, g, b]) => { let sum = 0; for (let at = 0; at < data.length; at += 4 * 37) if (data[at + 3]! > 200 && Math.hypot(data[at]! - r, data[at + 1]! - g, data[at + 2]! - b) < 90) sum += 1; return sum; }), ground = GROUNDS[near.indexOf(Math.min(...near))]!, room = Math.round(Math.max(width, height) * 0.05), wide = width + room * 2, out = new Uint8ClampedArray(wide * (height + room * 2) * 4);
  for (let at = 0; at < out.length; at += 4) { out[at] = ground[0]; out[at + 1] = ground[1]; out[at + 2] = ground[2]; out[at + 3] = 255; }
  for (let p = 0; p < width * height; p += 1) { const a = data[p * 4 + 3]! / 255; if (a === 0) continue; const to = ((Math.floor(p / width) + room) * wide + p % width + room) * 4; for (let c = 0; c < 3; c += 1) out[to + c] = data[p * 4 + c]! * a + ground[c]! * (1 - a); }
  return { width: wide, height: height + room * 2, data: out };
}

/** What the look is shown and asked. `box`: where the thing was asked for. */
export function gradeQuestion(photo: Pixels, box: Box, words: string, thing: Pick<Thing, 'box' | 'pixels'>): { readonly page: string; readonly words: string; readonly pictures: readonly Pixels[] } {
  const both: Box = { left: Math.min(box.left, thing.box.left), top: Math.min(box.top, thing.box.top), right: Math.max(box.right, thing.box.right), bottom: Math.max(box.bottom, thing.box.bottom) }, here = cut(photo, roomy(both, photo, 0.1)), alone = onGround(thing.pixels);
  return { page: GOOD_ENOUGH_PAGE, words: `The thing: ${words}.`, pictures: [view(here, '', whole(here), EDGE, true).pixels, view(alone, '', whole(alone), EDGE, true).pixels] };
}
export async function gradeOf(photo: Pixels, box: Box, words: string, thing: Pick<Thing, 'box' | 'pixels'>, ports: ToolPorts, signal: AbortSignal): Promise<{ readonly read: Grade | null; readonly usd: number }> {
  return askTwice(ports, { for: 'mask', model: 'small', ...gradeQuestion(photo, box, words, thing) }, readGrade, signal);
}

/** What a strict look says of holes in a thing, in all its words for them; and where it surely means one. In a shiny or green thing the even ground behind a hole is taken for a reflection, so there the filled one is asked about first. */
const HOLES = /\bholes?\b|magenta|see-through|\bthrough\b|cut away|cut out of|missing/iu, SURE_HOLES = /\bholes?\b|magenta shows|see-through|\bis cut away\b/iu;
export interface Kept { readonly thing: Thing; readonly grade: 'good' | 'small'; readonly tell: string }
/** A refused cut that can be handed out all the same, as it is or with its holes filled; null when neither can. */
export async function keptAfterAll(photo: Pixels, box: Box, words: string, { is, thing, why }: Nearly, ports: ToolPorts, signal: AbortSignal): Promise<{ readonly kept: Kept | null; readonly usd: number }> {
  if (is !== 'it' && is !== 'part') return { kept: null, usd: 0 };
  let usd = 0;
  const clean = { ...thing, pixels: withoutCrumbs(thing.pixels) }, filled = HOLES.test(why) ? withoutHoles(photo, clean) : null;
  for (const pixels of SURE_HOLES.test(why) ? [filled, clean.pixels] : [clean.pixels, filled]) {
    if (!pixels) continue;
    const one = { ...thing, pixels }, { read, usd: cost } = await gradeOf(photo, box, words, one, ports, signal);
    usd += cost;
    if (read && read.grade !== 'bad') return { kept: { thing: one, grade: read.grade, tell: read.tell }, usd };
  }
  return { kept: null, usd };
}
