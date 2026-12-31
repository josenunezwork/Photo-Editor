/**
 * Whether a small fault that an eye named is really there. A person who gets a red box on a good picture stops believing it, and each round
 * for nothing costs them half a minute. So a place counts when it is measured there (askLook/flaws.ts) or seen there from close by
 * (closeLook.ts); what neither finds is dropped. Of 36 known faults the two together kept 35, all but one faint patch, and of 36
 * claims about the same places in clean pictures they dropped 31.
 */
import { flaws } from '@/lib/automation/askLook/flaws';
import type { Doubt, Finished } from '@/lib/automation/askLook/look';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { CLOSE_PAGE, closeAsk } from './closeLook';
import type { DeskTask } from './takeDesk';

/** From here on a measure counts at a place that somebody named; alone, all over the picture, it would name too much. So far from the place, in pixels. */
const MEASURED = 0.4, NEAR = 8;
/** One question holds so many places. */
const MOST = 4;

const isNear = (one: Box, other: Box): boolean => one.left < other.right + NEAR && one.right > other.left - NEAR && one.top < other.bottom + NEAR && one.bottom > other.top - NEAR;
export const isSmall = ({ isMissed, place }: Doubt): boolean => place !== null && !isMissed;

interface Asked { readonly wish: string; readonly one: Finished; readonly doubts: readonly Doubt[]; readonly eye: NonNullable<DeskTask['freshEye']> }
/** What is left of them, in their order. What is no small place, a wish not done, stands as it is; and what nobody could look at, too. */
export async function trueFaults({ doubts, eye, one, wish }: Asked): Promise<{ readonly doubts: readonly Doubt[]; readonly dropped: readonly Doubt[]; readonly usd: number }> {
  const small = doubts.filter(isSmall).slice(0, MOST);
  if (!small.length) return { doubts, dropped: [], usd: 0 };
  const { before, now } = one, beside = before && before.width === now.width && before.height === now.height ? before : null, { read, said } = closeAsk(wish, small.map(({ place, why }) => ({ before: beside, now, box: place!.box, why })));
  const asked = eye(CLOSE_PAGE, said, 'large'), found = beside ? measured(beside, now) : [], isMeasured = (box: Box): boolean => found.some((flaw) => flaw.sure >= MEASURED && isNear(flaw.box, box)), got = await asked, seen = read(got.text);
  const dropped = small.filter(({ place }, n) => seen[n]?.isThere === false && !isMeasured(place!.box));
  return { doubts: doubts.filter((doubt) => !dropped.includes(doubt)), dropped, usd: got.usd };
}
/** A measure that breaks says nothing; the look is still there. */
function measured(before: Pixels, now: Pixels): ReturnType<typeof flaws> { try { return flaws(before, now); } catch { return []; } }

/** So far round a named place a mend may reach, in shares of the place and in pixels. */
const REACH = 0.6, LEAST = 48, /** Together they are at most this share of the picture: what is larger is looked at whole. */ MOST_THERE = 0.12;
/** Whether the later picture is the other one but for these places: then only they have to be looked at again. */
export function isOnlyThere(was: Pixels, is: Pixels, places: readonly Box[]): boolean {
  if (was.width !== is.width || was.height !== is.height || !places.length) return false;
  const free = places.map(({ bottom, left, right, top }) => { const by = Math.max(LEAST, REACH * Math.max(right - left, bottom - top)); return { left: left - by, top: top - by, right: right + by, bottom: bottom + by }; }), one = new Uint32Array(was.data.buffer, was.data.byteOffset, was.data.length >> 2), other = new Uint32Array(is.data.buffer, is.data.byteOffset, is.data.length >> 2);
  if (free.reduce((sum, { bottom, left, right, top }) => sum + (Math.min(was.width, right) - Math.max(0, left)) * (Math.min(was.height, bottom) - Math.max(0, top)), 0) > MOST_THERE * one.length) return false;
  for (let p = 0; p < one.length; p += 1) if (one[p] !== other[p]) { const x = p % was.width, y = (p - x) / was.width; if (!free.some(({ bottom, left, right, top }) => x >= left && x < right && y >= top && y < bottom)) return false; }
  return true;
}
