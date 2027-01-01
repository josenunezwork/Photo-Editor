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

/** A pixel is another one from so many of 255 on, which saving does not do; and less than this share of them is no change that a person sees. */
const OTHER = 24, SEEN = 0.0002;
/** Fewer are a change all the same where they lie side by side: a pin that is gone. So many of the 64 pixels of a square; saving moves 24 of them at most (seven photos, JPEG and WebP from quality 80 on). */
const CELL = 4, TOGETHER = 40;
/** A gentle change of light moves no pixel that far, but all of an area to one side; what saving does to it evens out. Areas so many to a side, and so many of 255. */
const AREAS = 24, MOVED = 3.5;
/** Whether it is a given photo as it was. Alone that is no fault: the photo may have been right already. */
export const isUntouched = (now: Pixels, given: readonly Pixels[]): boolean => given.some((one) => {
  if (one.width !== now.width || one.height !== now.height) return false;
  const sums = new Float64Array(AREAS * AREAS * 4), sizes = new Float64Array(AREAS * AREAS), { height, width } = now;
  const across = Math.ceil(width / CELL) + 1, cells = new Uint8Array(across * (Math.ceil(height / CELL) + 1));
  let other = 0;
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) {
    const area = (Math.floor(y * AREAS / height) * AREAS + Math.floor(x * AREAS / width)) * 4;
    let isOther = false;
    sizes[area / 4]! += 1;
    for (let c = 0; c < 4; c += 1) { const by = now.data[at + c]! - one.data[at + c]!; sums[area + c]! += by; if (by > OTHER || by < -OTHER) isOther = true; }
    if (isOther) { other += 1; cells[Math.floor(y / CELL) * across + Math.floor(x / CELL)]! += 1; }
  }
  return other < SEEN * width * height && !sums.some((sum, n) => Math.abs(sum) > MOVED * sizes[Math.floor(n / 4)]!)
    && !cells.some((many, n) => many > 0 && many + (cells[n + 1] ?? 0) + (cells[n + across] ?? 0) + (cells[n + across + 1] ?? 0) >= TOGETHER);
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

const NOT_GOOD = (why: string): string => `It did not come out well enough, so it was not used, and your photo is as it was: ${lower(ended(why))} Mark the place that is to change, or ask for one thing at a time.`;
/** More doubts than these, of which one says that the wish was not done. */
const MOST_DOUBTS = 2;

/** A new ground, or a new picture that the thing is laid into: there every fault of its outline is seen. A color or a light in the photo itself hides more. */
const LAID = /\b(?:newGround|ground|newFile|arrange|stand)\s*\(/u;
/** The photos that a tool was asked about. */
const photosIn = ({ steps }: Memory): readonly string[] => [...new Set([...steps.values()].flatMap(({ from, of }) => (from.includes(of) && isPicture(of) ? [of] : [])))];
/** Whether a step worked on this photo, or on a picture that was made of it: that one is told in words (“a picture made of cup.jpg”), which end like a name. */
export const isStepOf = ({ from, of }: Pick<Step, 'from' | 'of'>, source: string): boolean => of === source || (!from.includes(of) && from.includes(source));
export interface Judged { readonly wish: string; readonly program: string; readonly used: readonly Step[]; readonly memory: Memory; readonly looks: readonly Looked[]; /** The names of the pictures in which nothing is left. */ readonly emptied: ReadonlySet<string>; /** The names of those that are a given photo as it was. */ readonly untouched: ReadonlySet<string>; readonly canPaint: boolean; /** Programs of one line: free, and written again in seconds. */ readonly inLines?: boolean | undefined; /** The given ones, where there are several: a cut that failed in one photo says nothing of a picture made of another. */ readonly files?: readonly string[]; /** The program of a picture that is not of this one. */ readonly programOf?: ReadonlyMap<string, string>; /** Pictures that are held back for another reason. */ readonly also?: ReadonlyMap<string, string> }
/** Why a finished picture is not handed out, for the person; null when it is. */
function heldFor(name: string, { canPaint, emptied, inLines, looks, memory, files = photosIn(memory), program, untouched, used, wish }: Judged): string | null {
  if (emptied.has(name)) return NOTHING_LEFT;
  const doubts = looks.find((one) => one.name === name)?.doubts?.filter(({ isFaint }) => !isFaint) ?? [], gone = doubts.find(isGone);
  if (gone) return THING_GONE(gone.why);
  const missed = untouched.has(name) ? doubts.find(({ isMissed }) => isMissed) : undefined;
  if (missed) return NOTHING_DONE(missed.why);
  // One look can be wrong. Where it is said that the wish was not done, and faults are seen at places too, nobody stands behind it, and a line cost nothing.
  const undone = inLines ? doubts.find(({ isMissed }) => isMissed) : undefined;
  if (undone && doubts.length > MOST_DOUBTS) return NOT_GOOD(undone.why);
  const source = files.length > 1 ? sourceOf(name, files) : null, isOf = (step: Step): boolean => source === null || isStepOf(step, source), own = { steps: new Map([...memory.steps].filter(([, step]) => isOf(step))) };
  const hand = doubts.length ? tracedByHand(wish, program, used.filter(isOf), own) : null, worst = hand && (doubts.find(({ isMissed }) => isMissed) ?? (LAID.test(program) ? doubts[0] : undefined));
  if (hand && worst) return noCleanCut(hand.step.words, worst.why, canPaint);
  // A refused cut that was mended as a mask is no better than its look says: a part that was not reached counts anywhere, and on a new ground a fault at its edge is seen at once.
  const mended = used.filter((step) => step.tool === 'cutOut' && step.state === 'done' && step.made && step.nearly && isOf(step)), flaw = mended.length ? (doubts.find(({ isMissed }) => isMissed) ?? (LAID.test(program) ? doubts.find(isOfEdge) : undefined)) : undefined;
  // Of several, nobody knows which one is at fault: none is named then.
  return flaw ? noCleanCut(mended.length === 1 ? mended[0]!.words : 'the thing', flaw.why, canPaint) : null;
}

/** The same without what is not handed out. Of several the good ones stay, and the others are named. */
export function withoutHeld<T extends { readonly outcome: ProgramBoxOutcome; readonly looks: readonly Looked[] }>(end: T, judged: Judged): T {
  const { answer, results } = end.outcome;
  if (answer?.did !== 'done') return end;
  const held = new Map(results.flatMap((one) => { const why = one.kind === 'picture' ? judged.also?.get(one.name) ?? heldFor(one.name, { ...judged, program: judged.programOf?.get(one.name) ?? judged.program }) : null; return why ? [[one.name, why] as const] : []; }));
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
