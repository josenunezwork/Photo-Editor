/**
 * Whether a small fault that an eye named is really there. A person who gets a red box on a good picture stops believing it, and each round
 * for nothing costs them half a minute. So a place counts when it is measured there (askLook/flaws.ts) or seen there from close by
 * (closeLook.ts); what neither finds is taken back, and only with what is there instead. Of 36 known faults the two together kept 35, all but one faint patch, and of 36
 * claims about the same places in clean pictures they dropped 31.
 */
import { flaws } from '@/lib/automation/askLook/flaws';
import type { Answered, Doubt, Finished } from '@/lib/automation/askLook/look';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { hueOf, LIGHT, offHue, toneOf, type Tone } from '@/lib/automation/programBox/kit/hues';

import { CLOSE_PAGE, closeAsk } from './closeLook';
import type { DeskTask } from './takeDesk';

/** From here on a measure counts at a place that somebody named; alone, all over the picture, it would name too much. So far from the place, in pixels. */
const MEASURED = 0.4, NEAR = 8;
const AS_IT_WAS = 'Measured there: what is of another color than the thing is as it was in the photo.';
/** One question holds so many places. */
const MOST = 4;

const isNear = (one: Box, other: Box): boolean => one.left < other.right + NEAR && one.right > other.left - NEAR && one.top < other.bottom + NEAR && one.bottom > other.top - NEAR;
export const isSmall = ({ isMissed, place }: Doubt): boolean => place !== null && !isMissed;

interface Asked { readonly wish: string; readonly one: Finished; readonly doubts: readonly Doubt[]; readonly eye: NonNullable<DeskTask['freshEye']>; readonly checked?: string }
/** What is left of them, in their order. What is no small place, a wish not done, stands as it is; and what nobody could look at, too. */
export async function trueFaults({ checked, doubts, eye, one, wish }: Asked): Promise<{ readonly doubts: readonly Doubt[]; readonly answered: readonly Answered[]; readonly usd: number }> {
  const small = doubts.filter(isSmall).slice(0, MOST);
  if (!small.length) return { doubts, answered: [], usd: 0 };
  const { before, carried, now } = one, beside = before && before.width === now.width && before.height === now.height ? before : null, { read, said } = closeAsk(wish, small.map(({ place, why }) => ({ before: beside ?? carried ?? null, isCarried: beside === null, now, box: place!.box, why })), checked);
  const asked = eye(CLOSE_PAGE, said, 'large'), found = beside ? measured(beside, now) : [], isMeasured = (box: Box): boolean => found.some((flaw) => flaw.sure >= MEASURED && isNear(flaw.box, box)), got = await asked, seen = read(got.text);
  const answered = new Map<Doubt, string>(), called = new Map<Doubt, Doubt>();
  for (const [n, doubt] of small.entries()) {
    const { is = '', isThere, isUndone = false, shows = '', stays } = seen[n] ?? {}, { box } = doubt.place!;
    if (stays && beside && staysAsItWas(beside, now, box, stays)) answered.set(doubt, AS_IT_WAS);
    // Whoever takes a remark back says what is there instead; without that it stands.
    else if (isThere === false) { if (shows && !isMeasured(box)) answered.set(doubt, shows); }
    else if (is || isUndone) called.set(doubt, { ...doubt, why: is || doubt.why, ...(isUndone ? { isMissed: true as const } : {}) });
  }
  return { doubts: doubts.flatMap((doubt) => (answered.has(doubt) ? [] : [called.get(doubt) ?? doubt])), answered: [...answered].map(([{ why }, instead]) => ({ why, instead })), usd: got.usd };
}
/** A measure that breaks says nothing; the look is still there. */
function measured(before: Pixels, now: Pixels): ReturnType<typeof flaws> { try { return flaws(before, now); } catch { return []; } }

/** Brass looks gray beside red, and every eye says so. Whether something of another hue than the thing has changed is told by the pixels: a real change is a patch, and what the new color leaves at the rim of small teeth is none. `meant`: the color that part had. A part of the thing's own hue cannot be told from it here: brown haze over the blue bag whose blue handles went brown is no matter for this measure, and the word stands. */
const CHANGED = 40, FOREIGN = 0.05, OTHER_NOW = 0.05, DARK = 0.18, PATCH = 4, ENOUGH = 200;
export function staysAsItWas(before: Pixels, now: Pixels, { bottom, left, right, top }: Box, meant: readonly [number, number, number]): boolean {
  const x0 = Math.max(0, Math.floor(left)), y0 = Math.max(0, Math.floor(top)), width = Math.min(now.width, Math.ceil(right)) - x0, height = Math.min(now.height, Math.ceil(bottom)) - y0, at = (p: number): number => ((Math.floor(p / width) + y0) * now.width + (p % width) + x0) * 4, all = Math.max(0, width * height), sum = [0, 0, 0];
  const offBy = (q: number): number => Math.abs(now.data[q]! - before.data[q]!) + Math.abs(now.data[q + 1]! - before.data[q + 1]!) + Math.abs(now.data[q + 2]! - before.data[q + 2]!), toneAt = ({ data }: Pixels, q: number): Tone => toneOf(data[q]!, data[q + 1]!, data[q + 2]!);
  let many = 0, foreign = 0;
  for (let p = 0; p < all; p += 1) { const q = at(p); if (offBy(q) > CHANGED) { many += 1; for (let c = 0; c < 3; c += 1) sum[c]! += before.data[q + c]!; } }
  if (!many) return true;
  const thing = hueOf(toneOf(...sum.map((one) => Math.round(one / many)) as [number, number, number])), run = new Uint8Array(all);
  if (offHue(hueOf(toneOf(...meant as [number, number, number])), thing) < FOREIGN) return false;
  for (let p = 0; p < all; p += 1) {
    const q = at(p), was = toneAt(before, q), is = toneAt(now, q);
    if (was[0] / LIGHT < DARK || offHue(hueOf(was), thing) < FOREIGN) continue;
    foreign += 1;
    if (Math.hypot(was[0] - is[0], was[1] - is[1], was[2] - is[2]) < OTHER_NOW) continue;
    // The side of the largest square of such pixels that ends here.
    run[p] = 1 + (p % width && p >= width ? Math.min(run[p - 1]!, run[p - width]!, run[p - width - 1]!) : 0);
    if (run[p]! >= PATCH) return false;
  }
  // With next to nothing of another hue there, nothing was measured, and the word stands.
  return foreign >= ENOUGH;
}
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
