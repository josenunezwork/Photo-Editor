/**
 * The close look at a cut by a small model that sees pictures, for what colors cannot tell: whether a white place in a white thing is
 * a hole or print, and whether a cord is missing. Whoever calls sends it, and pays for it. Tried on 94 saved cuts: of 43 usable ones that
 * called themselves good it doubted 3, each for a small fault that was there.
 */
import { boxOf, cut, scaled, wider, within } from '@/lib/automation/askChain/picture';
import { outlined } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { grown } from './grown';
import type { Spots } from './spots';

export interface CutEyeAsk {
  readonly page: string; readonly words: string; readonly pictures: readonly Pixels[];
  /** Asked once more about places where the first answer and the photo do not say the same. It is for a stronger model: a small one took gaps in a basket for wire. Who has none answers null. */
  readonly isAgain?: boolean;
}
/** The answer in the model's own words, or null when there was none. */
export type CutEye = (ask: CutEyeAsk, signal: AbortSignal) => Promise<string | null>;
/** Places that lie together, as the letters of a word do: one question for all of them. */
export interface Place { readonly cells: readonly number[]; readonly share: number; /** The least step at the rim of its spots, in Lab. */ readonly step: number }
/** So near to each other small spots are one place, as a share of the long side, from so many on: the letters of a line. So many places are asked about; the long side of a picture, and of a close one. */
const NEAR = 0.02, LETTERS = 4, MOST = 8, EDGE = 768, CLOSE = 448;
/** The long side of the pictures in which the whole cut is compared; the room round it; and the flat ground, which no product has. */
const WHOLE = 900, AROUND = 0.15, MAGENTA = [214, 0, 170];
/** Around a place, as a share of its size, and at least so many pixels of the copy. */
const ROOM = 0.8, ROOM_AGAIN = 2.5, LEAST = 24;

export const PLACES_PAGE = `You check how a thing was cut out of a photo. The first picture is the photo there. The second is the same frame with only the thing that was cut out, on flat magenta: magenta is what was taken away. Each further picture shows one place of the photo close up, with a thin green line round the spot that is asked about.
For each place answer "background" when the spot shows what lies behind the thing: a drilled hole, a slot, the inside of a handle or a ring, a gap between leaves, links or wires, or a piece of backdrop beside its edge. Answer "thing" when the spot is a part of the thing itself: its print, a label, white paint, a stone or an inlay, a gloss, a pale side of it.
Answer with JSON alone, one entry for each close picture, in their order: {"places": [{"see": "what the spot is, in a few words", "is": "background" or "thing"}]}`;

export const WHOLE_PAGE = `You check how a thing was cut out of a photo, for a shop. The first picture is the photo. The second is the same with a line along the cut. The third shows only what was cut out, on flat magenta: magenta is what was taken away.
Go once round the line, clockwise from the top, and compare the pictures at each step. Then answer two questions.
"whole": is every part of the thing in the third picture? "no" when a cord, strap, handle, foot, corner or label is missing or ends in the air, when a piece is bitten out of its edge, or when it is see-through where it should be solid. Where the photo itself ends the thing, that is no fault.
"only": is there nothing but the thing? "no" when a second object, a piece of the table or wall, a shadow, or the old background in a hole came along.
A slightly rough edge is no fault. Say "no" only when you can name the place.
Answer with JSON alone: {"why": "what is wrong and where, or nothing", "whole": "yes" or "no", "only": "yes" or "no"}`;

/** The filled holes and strips of a cut, those that lie together as one, the largest first. */
export function placesOf({ all, height, width }: Spots): readonly Place[] {
  const open = all.filter(({ kind }) => kind !== 'bite'), near = Math.max(2, Math.round(Math.max(width, height) * NEAR / 2)), left = new Set(open), out: Place[] = [];
  for (const first of open) if (left.delete(first)) {
    const mine = [first];
    for (const one of mine) for (const other of left) if (Math.max(one.box.left - other.box.right, other.box.left - one.box.right) * width < near && Math.max(one.box.top - other.box.bottom, other.box.top - one.box.bottom) * height < near) { left.delete(other); mine.push(other); }
    for (const some of mine.length < LETTERS ? mine.map((one) => [one]) : [mine]) out.push({ cells: some.flatMap(({ cells }) => cells), share: some.reduce((sum, { share }) => sum + share, 0), step: Math.min(...some.map(({ step }) => step)) });
  }
  return out.sort((a, b) => b.share - a.share);
}

/** The part round the thing, and the same with only the thing on a flat ground that no product has. */
function sides(photo: Pixels, cover: Uint8Array): { readonly area: Box; readonly only: Pixels } | null {
  const box = boxOf(cover, photo.width);
  if (!box) return null;
  const only: Pixels = { ...photo, data: photo.data.slice() };
  cover.forEach((value, p) => { MAGENTA.forEach((ground, c) => { only.data[p * 4 + c] = Math.round((photo.data[p * 4 + c]! * value + ground * (255 - value)) / 255); }); });
  return { area: within(wider(box, Math.max(box.right - box.left, box.bottom - box.top) * AROUND), photo), only };
}

/** Who calls a place a part of the thing and a hole in one breath has not told which. */
const HOLE = /\b(?:gap|hole|opening|slot)s?\b/iu;
/** Of each place, whether the ground is seen there; null where the answer does not say. `photo` and `cover` are the copy in which the places were found. */
export async function lookAtPlaces(photo: Pixels, cover: Uint8Array, thing: string, places: readonly Place[], eye: CutEye, signal: AbortSignal, isAgain = false): Promise<readonly (boolean | null)[]> {
  const asked = places.slice(0, MOST), { width } = photo, seen = sides(photo, cover);
  if (!seen) return [];
  const close = asked.map(({ cells }) => {
    const box = boxOfCells(cells, width), frame = within(wider(box, Math.max(LEAST, Math.max(box.right - box.left, box.bottom - box.top) * (isAgain ? ROOM_AGAIN : ROOM))), photo), part = cut(photo, frame), w = frame.right - frame.left, h = frame.bottom - frame.top, by = Math.max(1, Math.min(6, Math.floor(CLOSE / Math.max(w, h)))), large: Pixels = { width: w * by, height: h * by, data: new Uint8ClampedArray(w * by * h * by * 4) }, spot = new Uint8Array(w * by * h * by);
    const mine = new Set(cells);
    for (let p = 0; p < spot.length; p += 1) { const x = Math.floor(p % large.width / by), y = Math.floor(Math.floor(p / large.width) / by), from = (y * w + x) * 4; large.data.set(part.data.subarray(from, from + 4), p * 4); spot[p] = Number(mine.has((y + frame.top) * width + x + frame.left)); }
    const line = grown(spot, large.width, large.height, 2);
    line.forEach((value, p) => { if (value && !spot[p]) large.data.set([0, 200, 80, 255], p * 4); });
    return scaled(large, CLOSE);
  });
  const answer = await eye({ page: PLACES_PAGE, words: `The thing is “${thing}”. ${asked.length.toString()} place${asked.length > 1 ? 's' : ''} to answer about, from the third picture on.`, pictures: [scaled(cut(photo, seen.area), EDGE), scaled(cut(seen.only, seen.area), EDGE), ...close], ...(isAgain ? { isAgain } : {}) }, signal);
  signal.throwIfAborted();
  const said = jsonOf(answer).places;
  return Array.from({ length: places.length }, (_, n) => { const one: unknown = Array.isArray(said) ? said[n] : null, { is, see } = typeof one === 'object' && one !== null ? one as { is?: unknown; see?: unknown } : { is: one, see: '' }; return is === 'background' ? true : is === 'thing' && !(typeof see === 'string' && HOLE.test(see)) ? false : null; });
}

/** What a look at the whole cut says: what is plainly wrong, in a few words, or null; and whether nothing else came along. */
export interface WholeLook { readonly wrong: string | null; readonly isAlone: boolean }
/** Null when nobody can read the answer, twice. */
export async function readWhole(photo: Pixels, cover: Uint8Array, thing: string, eye: CutEye, signal: AbortSignal, tries = 2): Promise<WholeLook | null> {
  const seen = sides(photo, cover);
  if (!seen) return null;
  const { area, only } = seen, part = scaled(cut(photo, area), WHOLE), gray: Pixels = { ...photo, data: new Uint8ClampedArray(photo.data.length) };
  cover.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
  const small = scaled(cut(gray, area), WHOLE).data, line = outlined(part, Uint8Array.from({ length: part.width * part.height }, (_, p) => small[p * 4 + 3]!)), pictures = [part, line, scaled(cut(only, area), WHOLE)];
  for (let left = tries; left > 0; left -= 1) {
    const said = jsonOf(await eye({ page: WHOLE_PAGE, words: `The thing is “${thing}”.`, pictures }, signal)), isAlone = said.only !== 'no';
    signal.throwIfAborted();
    if (said.whole === 'yes' && said.only === 'yes') return { wrong: null, isAlone };
    if (said.whole === 'no' || said.only === 'no') return { isAlone, wrong: typeof said.why === 'string' && said.why.trim() ? said.why.trim().slice(0, 240) : said.whole === 'no' ? 'a part of it is missing.' : 'something that is not a part of it came along.' };
  }
  return null;
}
/** The same, for a cut that nothing else speaks against: an answer that cannot be read says nothing. */
export const lookAtWhole = async (photo: Pixels, cover: Uint8Array, thing: string, eye: CutEye, signal: AbortSignal): Promise<string | null> => (await readWhole(photo, cover, thing, eye, signal, 1))?.wrong ?? null;

function jsonOf(answer: string | null): Record<string, unknown> {
  if (answer === null) return {};
  try { const raw: unknown = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); return typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}; } catch { return {}; }
}

function boxOfCells(cells: readonly number[], width: number): Box {
  let left = width, top = Infinity, right = 0, bottom = 0;
  for (const p of cells) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return { left, top, right, bottom };
}
