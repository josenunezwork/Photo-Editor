/**
 * What is not handed out, though a program calls it done, and what the person hears in its place. Counted over 200 requests: a picture
 * with nothing left on it went out with “The label is gone”, though the look had said so; and of 28 results on an outline that was drawn
 * by eye and that a look had faulted, none could be used. A doubt beside such a picture is no help; the way on is.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Doubt, Looked } from '@/lib/automation/askLook/look';
import { isPicture, sourceOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { isOfEdge } from './edgeOnce';
import type { Memory, Step } from './passes';
import { tracedByHand } from './tracedByHand';
import { nameOf } from './unasked';

/** So much of a picture in one color is a picture of nothing; of the photo it came from so much less was. Within so many of 255. */
const EMPTY = 0.997, LESS = 0.02, SAME = 6, EACH = 5;
/** Counted apart from all 4096 steps of color, white too. */
const CLEAR = 4096;
/** Of a picture, how much lies within a hair of its most common color. */
function evenShare({ data }: Pixels): number {
  const count = new Uint32Array(CLEAR + 1), of = (at: number): number => (data[at + 3]! < 8 ? CLEAR : (data[at]! >> 4) << 8 | (data[at + 1]! >> 4) << 4 | data[at + 2]! >> 4);
  let all = 0, same = 0;
  for (let at = 0; at < data.length; at += 4 * EACH) { count[of(at)]! += 1; all += 1; }
  const most = count.indexOf(count.reduce((a, b) => Math.max(a, b), 0));
  // Its middle, from the pixels themselves: a color at the edge of a step falls to both sides of it.
  let r = 0, g = 0, b = 0, n = 0;
  for (let at = 0; at < data.length; at += 4 * EACH) if (of(at) === most) { r += data[at]!; g += data[at + 1]!; b += data[at + 2]!; n += 1; }
  for (let at = 0; at < data.length; at += 4 * EACH) if (most === CLEAR ? data[at + 3]! < 8 : Math.max(Math.abs(data[at]! - r / n), Math.abs(data[at + 1]! - g / n), Math.abs(data[at + 2]! - b / n)) <= SAME) same += 1;
  return same / Math.max(1, all);
}
const WANTS_NOTHING = /\b(?:blank|empty)\b/iu;
/** Whether nothing but a ground is left, where the given photos show something. */
export const isEmptied = (wish: string, now: Pixels, given: readonly Pixels[]): boolean => !WANTS_NOTHING.test(wish) && given.length > 0 && evenShare(now) > EMPTY && given.every((one) => evenShare(one) < EMPTY - LESS);

/** A pixel is another one from so many of 255 on, which saving does not do; and less than this share of them is no change that a person sees. */
const OTHER = 24, SEEN = 0.0002;
/** Whether it is a given photo as it was. Alone that is no fault: the photo may have been right already. */
export const isUntouched = (now: Pixels, given: readonly Pixels[]): boolean => given.some((one) => {
  if (one.width !== now.width || one.height !== now.height) return false;
  let other = 0;
  for (let at = 0; at < now.data.length; at += 4) if ([0, 1, 2, 3].some((c) => Math.abs(one.data[at + c]! - now.data[at + c]!) > OTHER)) other += 1;
  return other < SEEN * now.width * now.height;
});

/** What a look says of a picture whose thing is not there any more. */
const GONE = /\b(?:gone|missing|vanished|disappeared) (?:entirely|completely|altogether|from the picture)\b|\b(?:entirely|completely|wholly) (?:gone|missing|vanished|erased)\b|\b(?:blank|empty) (?:white |plain )?(?:page|picture|image|canvas)\b|\bnot in the picture at all\b|\bno \S+(?: \S+)? appears anywhere\b/iu;
const isGone = ({ isMissed, why }: Doubt): boolean => isMissed === true && GONE.test(why);

const lower = (text: string): string => `${text.charAt(0).toLowerCase()}${text.slice(1)}`, ended = (text: string): string => `${text.trim().replace(/[.\s]*$/u, '')}.`;
const FREE = 'a photo where it stands free in front of an even ground', HAND = 'your own cut: Quick Selection (Q), then Cut Out in the bar', MODEL = 'an image model connected in the settings, which can find a hard edge for a few cents';
const waysOn = (canPaint: boolean): string => `What helps: ${canPaint ? `${FREE}, or ${HAND}` : `${FREE}; ${HAND}; or ${MODEL}`}.`;
/** For a thing that no cutter got: what was tried, and the way on. */
export const noCleanCut = (words: string, why: string | null, canPaint: boolean): string => `${nameOf(words)} could not be cut out cleanly, so your photo is as it was.${why ? ` The best try had this fault: ${lower(ended(why))}` : ''} ${waysOn(canPaint)}`;
const NOTHING_LEFT = 'Only an empty picture was left at the end, so it was not used, and your photo is as it was. Say what is to stay and what is to go, or mark the place that is to change.';
const THING_GONE = (why: string): string => `What should have stayed was gone at the end, so the result was not used, and your photo is as it was: ${lower(ended(why))} Say what is to stay and what is to go, or mark the place that is to change.`;

const NOTHING_DONE = (why: string): string => `It was not done, and your photo is as it was: ${lower(ended(why))} Mark the place that is to change, or ask for one thing at a time.`;

/** A new ground, or a new picture that the thing is laid into: there every fault of its outline is seen. A color or a light in the photo itself hides more. */
const LAID = /\b(?:newGround|newFile|arrange|stand)\s*\(/u;
export interface Judged { readonly wish: string; readonly program: string; readonly used: readonly Step[]; readonly memory: Memory; readonly looks: readonly Looked[]; /** The names of the pictures in which nothing is left. */ readonly emptied: ReadonlySet<string>; /** The names of those that are a given photo as it was. */ readonly untouched: ReadonlySet<string>; readonly canPaint: boolean }
/** Of many photos an outline tells only of the one it was drawn on. */
const isMadeOf = (name: string, photo: string, { steps }: Memory): boolean => { const photos = [...new Set([...steps.values()].map((step) => step.of).filter(isPicture))], from = sourceOf(name, photos); return from === null || from === photo || !photos.includes(photo); };
/** Why a finished picture is not handed out, for the person; null when it is. */
function heldFor(name: string, { canPaint, emptied, looks, memory, program, untouched, used, wish }: Judged): string | null {
  if (emptied.has(name)) return NOTHING_LEFT;
  const doubts = looks.find((one) => one.name === name)?.doubts ?? [], gone = doubts.find(isGone);
  if (gone) return THING_GONE(gone.why);
  const missed = untouched.has(name) ? doubts.find(({ isMissed }) => isMissed) : undefined;
  if (missed) return NOTHING_DONE(missed.why);
  const drawn = doubts.length ? tracedByHand(wish, program, used, memory) : null, hand = drawn && isMadeOf(name, drawn.step.of, memory) ? drawn : null, worst = hand && (doubts.find(({ isMissed }) => isMissed) ?? (LAID.test(program) ? doubts[0] : undefined));
  if (hand && worst) return noCleanCut(hand.step.words, worst.why, canPaint);
  // A refused cut that was mended as a mask is no better than its look says: a part that was not reached counts anywhere, and on a new ground a fault at its edge is seen at once.
  const mended = used.find(({ made, nearly, of, state, tool }) => tool === 'cutOut' && state === 'done' && made && nearly && isMadeOf(name, of, memory)), flaw = mended && (doubts.find(({ isMissed }) => isMissed) ?? (LAID.test(program) ? doubts.find(isOfEdge) : undefined));
  return mended && flaw ? noCleanCut(mended.words, flaw.why, canPaint) : null;
}

/** The same without what is not handed out. Of several the good ones stay, and the others are named. */
export function withoutHeld<T extends { readonly outcome: ProgramBoxOutcome; readonly looks: readonly Looked[] }>(end: T, judged: Judged): T {
  const { answer, results } = end.outcome;
  if (answer?.did !== 'done') return end;
  const held = new Map(results.flatMap((one) => { const why = one.kind === 'picture' ? heldFor(one.name, judged) : null; return why ? [[one.name, why] as const] : []; }));
  if (!held.size) return end;
  const left = results.filter(({ name }) => !held.has(name)), [[, why]] = [...held] as [[string, string]];
  // What is no picture tells of pictures that are not there any more.
  if (!left.some(({ kind }) => kind === 'picture')) return { ...end, looks: [], outcome: { ...end.outcome, results: [], answer: { did: 'refuse', value: null, say: why } } };
  // The program's own words are of all of them, and not true any more.
  return { ...end, looks: end.looks.filter(({ name }) => !held.has(name)), outcome: { ...end.outcome, results: left, answer: { ...answer, say: `${left.filter(({ kind }) => kind === 'picture').length.toString()} of ${results.filter(({ kind }) => kind === 'picture').length.toString()} pictures came out well. Left out: ${[...held].map(([name, said]) => `${name}. ${said}`).join(' ')}` } } };
}

/** Nothing came of any program: what stood in the way, and what to do, never silence. */
export function endInWords({ steps }: Memory, canPaint: boolean): string {
  const refused = [...steps.values()].filter(({ state, tool }) => state === 'refused' && tool === 'cutOut').at(-1);
  return refused ? noCleanCut(refused.words, null, canPaint) : 'It did not work in three tries, so nothing was made, and your files are as they were. Ask for one thing at a time, or say where in the photo it is: “the cup on the left”.';
}
