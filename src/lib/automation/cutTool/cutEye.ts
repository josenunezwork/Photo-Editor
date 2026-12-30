/**
 * One close look at a cut by a small model that sees pictures, for what colors cannot tell: whether a white place in a white thing is
 * a hole or print, and whether a part is missing. Whoever calls sends it; without it such a cut says `look`.
 */
import { cut, isEmpty, scaled, within, wider } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { grown } from './grown';
import type { Spots } from './spots';

export interface CutEyeAsk { readonly page: string; readonly words: string; readonly pictures: readonly Pixels[] }
/** The answer in the model's own words, or null when there was none. */
export type CutEye = (ask: CutEyeAsk, signal: AbortSignal) => Promise<string | null>;
/** Places that lie together, as the letters of a word do: one question for all of them. */
export interface Place { readonly cells: readonly number[]; readonly share: number }
export interface CutSeen { /** Of each place, whether the ground is seen there; null where the answer does not say. */ readonly isGround: readonly (boolean | null)[]; readonly missing: string; readonly along: string }

/** So near to each other small spots are one place, as a share of the long side, from so many on: the letters of a line. So many places are asked about; the long side of a picture, and of a close one. */
const NEAR = 0.02, LETTERS = 4, MOST = 8, EDGE = 768, CLOSE = 448;
/** Around a place, as a share of its size, and at least so many pixels of the copy. */
const ROOM = 0.8, LEAST = 24;

export const EYE_PAGE = `You check how a thing was cut out of a photo. The first picture is the photo there. The second is the same frame with only the thing that was cut out, on flat magenta: magenta is what was taken away. Each further picture shows one place of the photo close up, with a thin green line round the spot that is asked about.
For each place answer "background" when the spot shows what lies behind the thing: a drilled hole, a slot, the inside of a handle or a ring, a gap between leaves, links or wires, or a piece of backdrop beside its edge. Answer "thing" when the spot is a part of the thing itself: its print, a label, white paint, a stone or an inlay, a gloss, a pale side of it.
Then compare the first two pictures along the whole outline. "missing": a part of the thing that is in the photo and was taken away, as a cord, a strap, a corner, a bite out of its edge. "along": something in the second picture that is not the thing, as a second object, a piece of the table, its shadow. Name only what you plainly see; else "".
Answer with JSON alone, one entry in "places" for each close picture, in their order: {"places": [{"see": "what the spot is, in a few words", "is": "background" or "thing"}], "missing": "", "along": ""}`;

/** The filled holes and strips of a cut, those that lie together as one, the largest first. */
export function placesOf({ all, height, width }: Spots): readonly Place[] {
  const open = all.filter(({ kind }) => kind !== 'bite'), near = Math.max(2, Math.round(Math.max(width, height) * NEAR / 2)), left = new Set(open), out: Place[] = [];
  for (const first of open) if (left.delete(first)) {
    const mine = [first];
    for (const one of mine) for (const other of left) if (Math.max(one.box.left - other.box.right, other.box.left - one.box.right) * width < near && Math.max(one.box.top - other.box.bottom, other.box.top - one.box.bottom) * height < near) { left.delete(other); mine.push(other); }
    for (const some of mine.length < LETTERS ? mine.map((one) => [one]) : [mine]) out.push({ cells: some.flatMap(({ cells }) => cells), share: some.reduce((sum, { share }) => sum + share, 0) });
  }
  return out.sort((a, b) => b.share - a.share);
}

/** `photo` and `cover` are the copy in which the places were found. */
export async function lookAtCut(photo: Pixels, cover: Uint8Array, thing: string, places: readonly Place[], eye: CutEye, signal: AbortSignal): Promise<CutSeen | null> {
  const asked = places.slice(0, MOST), { width } = photo, all = boxOfCells(cover.reduce<number[]>((cells, value, p) => { if (value >= 128) cells.push(p); return cells; }, []), width), area = within(wider(all, Math.max(all.right - all.left, all.bottom - all.top) * 0.12), photo);
  if (isEmpty(area)) return null;
  const only: Pixels = { ...photo, data: photo.data.slice() };
  cover.forEach((value, p) => { [214, 0, 170].forEach((ground, c) => { only.data[p * 4 + c] = Math.round((photo.data[p * 4 + c]! * value + ground * (255 - value)) / 255); }); });
  const close = asked.map(({ cells }) => {
    const box = boxOfCells(cells, width), frame = within(wider(box, Math.max(LEAST, Math.max(box.right - box.left, box.bottom - box.top) * ROOM)), photo), part = cut(photo, frame), w = frame.right - frame.left, h = frame.bottom - frame.top, by = Math.max(1, Math.min(6, Math.floor(CLOSE / Math.max(w, h)))), large: Pixels = { width: w * by, height: h * by, data: new Uint8ClampedArray(w * by * h * by * 4) }, spot = new Uint8Array(w * by * h * by);
    const mine = new Set(cells);
    for (let p = 0; p < spot.length; p += 1) { const x = Math.floor(p % large.width / by), y = Math.floor(Math.floor(p / large.width) / by), from = (y * w + x) * 4; large.data.set(part.data.subarray(from, from + 4), p * 4); spot[p] = Number(mine.has((y + frame.top) * width + x + frame.left)); }
    const line = grown(spot, large.width, large.height, 2);
    line.forEach((value, p) => { if (value && !spot[p]) large.data.set([0, 200, 80, 255], p * 4); });
    return scaled(large, CLOSE);
  });
  const answer = await eye({ page: EYE_PAGE, words: `The thing is “${thing}”. ${asked.length ? `${asked.length.toString()} place${asked.length > 1 ? 's' : ''} to answer about, from the third picture on.` : 'There are no places: "places" is [].'}`, pictures: [scaled(cut(photo, area), EDGE), scaled(cut(only, area), EDGE), ...close] }, signal);
  signal.throwIfAborted();
  return answer === null ? null : readEye(answer, places.length);
}

export function readEye(answer: string, count: number): CutSeen | null {
  const from = answer.indexOf('{'), to = answer.lastIndexOf('}');
  let raw: unknown = null;
  try { raw = JSON.parse(answer.slice(from, to + 1)); } catch { return null; }
  if (typeof raw !== 'object' || raw === null) return null;
  const { along, missing, places } = raw as Record<string, unknown>, said = Array.isArray(places) ? places : [], words = (value: unknown): string => (typeof value === 'string' ? value.trim().slice(0, 200) : '');
  return { isGround: Array.from({ length: count }, (_, n) => { const one = said[n] as { is?: unknown } | string | undefined, is = typeof one === 'object' ? one.is : one; return is === 'background' ? true : is === 'thing' ? false : null; }), missing: words(missing), along: words(along) };
}

function boxOfCells(cells: readonly number[], width: number): Box {
  let left = width, top = Infinity, right = 0, bottom = 0;
  for (const p of cells) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return { left, top, right, bottom };
}
