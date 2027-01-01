/**
 * All that measures a finished picture around the questions of the last look (askLook): where it changed, its edges, the places
 * to show, and what a tool can mend there. On a large photo that is seconds of arithmetic, so it has a worker of its own.
 */
import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { gainOf } from '@/lib/automation/askLook/better';
import { lastLook } from '@/lib/automation/askLook/edges';
import { lookAtLight } from '@/lib/automation/askLook/lightOnly';
import { lookAt, SOONER, type Finished, type Looked } from '@/lib/automation/askLook/look';
import { mendedAt } from '@/lib/automation/askLook/mended';
import { placeAt } from '@/lib/automation/askLook/pairs';

import { compared, type Compared } from './finishedIn';
import { askedOfEye, NOBODY_SAID, unaskedIn, type FoundThing } from './unasked';

export type Asks = (question: Omit<ModelAsk, 'model'>) => Promise<string | null>;
/** `known`: what the look is told besides; `canMend`: whether a mend can go back to where the picture came from. */
export interface LookStart { readonly wish: string; readonly one: Finished; readonly known: string; readonly pictures: number; readonly given: readonly Pixels[]; readonly canMend: boolean; /** Its program did nothing but light and color. */ readonly isLight?: boolean; /** Its program did nothing but cut things out and lay them on a plain ground (askLook/cutsOnly.ts). */ readonly isCuts?: boolean; /** What was cut out of the only photo: measured for what changed in it though nobody asked. */ readonly found?: { readonly things: readonly FoundThing[]; readonly isDrawn: boolean } }
/** `now`: the picture with its faults mended; null when it is as it was. */
export interface LookedOver { readonly looked: Looked; readonly now: Pixels | null }
export interface GainStart { readonly wish: string; readonly before: Finished; readonly now: Finished; /** What a program checked, for whoever holds them against each other. */ readonly known?: string }

export async function lookOver({ canMend, found, given, isCuts = false, isLight = false, known, one, pictures, wish }: LookStart, small: Asks, large: Asks): Promise<LookedOver> {
  const { before, now } = one;
  if (isLight && before && !one.part && before.width === now.width && before.height === now.height) return { looked: await lookAtLight(wish, { ...one, before }, small, large), now: null };
  const [photo] = given, measured = found && photo ? unaskedIn(wish, photo, one.now, { ...found, laid: one.laid }) : [], unasked = measured.flatMap(({ box, isFault, why }) => (isFault ? [{ place: box && placeAt(photo!, one.now, box), why }] : []));
  // Its first question goes out before anything else is measured.
  const seen = lookAt(wish, { ...one, known: [known, askedOfEye(measured, one.now)].filter(Boolean).join('\n\n') }, small, isCuts ? SOONER : undefined, large);
  seen.catch(() => undefined);
  // Where nobody answered, the question goes to the person.
  const withUnasked = (looked: Looked): Looked => { const all = [...unasked, ...(looked.doubts === null ? measured.flatMap(({ box, isFault, why }) => (isFault ? [] : [{ place: box && placeAt(photo!, one.now, box), why: `${why} ${NOBODY_SAID}`, isSlight: true as const }])) : [])]; return all.length ? { ...looked, doubts: [...all, ...looked.doubts ?? []] } : looked; };
  const looked = await lastLook(wish, one, seen, pictures, small, large, isCuts);
  // A mend is looked at twice more, and what is left here is small or for a new cut.
  if (!canMend || isCuts) return { looked: withUnasked(looked), now: null };
  const after = await mendedAt(wish, one, looked, given, large);
  return { looked: withUnasked(after.looked), now: after.now === one.now ? null : after.now };
}
export const gain = ({ before, known, now, wish }: GainStart, small: Asks): Promise<number> => gainOf(wish, before, now, async (question) => await small(question) ?? '', known);

/** All of it, in the page or aside. */
export interface LookPort { readonly compare: (all: Parameters<typeof compared>, signal: AbortSignal) => Promise<Compared[]>; readonly over: (start: LookStart, small: Asks, large: Asks, signal: AbortSignal) => Promise<LookedOver>; readonly gain: (start: GainStart, small: Asks, signal: AbortSignal) => Promise<number> }
export const lookHere: LookPort = { compare: (all) => Promise.resolve(compared(...all)), over: lookOver, gain };
/** Its own worker: no look needs the code for it (compareGiven.worker.ts). */
export interface CompareWork { readonly compare: Parameters<typeof compared> }
export type LookWork = { readonly over: LookStart } | { readonly gain: GainStart };
