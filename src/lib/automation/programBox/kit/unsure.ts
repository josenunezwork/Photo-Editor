/**
 * A cut that did not come out right does not stop a program: it comes back with how sure it is and where it is wrong, and that is printed.
 * Above the line it may be built on, and whoever looks at the end is told where to look. Below it nothing is: a bad edge would go out in silence.
 */
import { toldPlace } from '@/lib/automation/programBox/seenUnit';
import { CAREFUL } from '@/lib/automation/programBox/seenWords';

import type { WrongPlace } from './maskOf';

/** The share of a rim on edges of the photo from which a cut is built on. */
export const SURE = 0.7;
/** Why a rim was not measured: nobody has looked at the cut, or whoever looked saw another thing in it. Then `sure` is 0. */
export type Unmeasured = 'unseen' | 'other';
export interface Unsure { readonly name?: string; readonly sure?: number; readonly unmeasured?: Unmeasured; readonly wrong?: readonly WrongPlace[] }
/** What is known of its rim. Called 0 %, one that nobody measured sends its writer to mend an outline without a fault. */
export const rimSaid = ({ sure = 0, unmeasured }: Unsure): string => (unmeasured === 'unseen' ? 'nobody has looked at it, so nobody knows whether its outline is right' : unmeasured === 'other' ? 'whoever looked at it saw another thing in it' : `${Math.round(sure * 100).toString()} % of its rim lies on an edge of the photo`);
export const isBuiltOn = (one: Unsure | undefined): boolean => one?.sure !== undefined && one.sure >= SURE;
const placesOf = ({ wrong = [] }: Unsure): string => wrong.slice(0, 3).map((place) => `at ${toldPlace(place, null, 'own')} ${place.say}`).join('; ');
export const warned = (words: string, one: Unsure): string => `${CAREFUL}cutOut “${words}” is not sure: ${rimSaid(one)}${placesOf(one) ? `; ${placesOf(one)}` : ''}. ${isBuiltOn(one) ? 'It can be built on; look there afterwards.' : `Nothing can be built on it before it is mended: maskOf(photo, thing) and then .without(…), .join(…) or .flood(…), or another way to the thing.${one.unmeasured === 'unseen' ? ' Or give a box close around all of it.' : ''}`}`;

/** Stops what would build on a thing that is too unsure, wherever it stands among what was given. */
export function checkBuilt(command: string, given: readonly unknown[]): void {
  for (const one of given.flat()) {
    // What a command made and tells of (told.ts) is no cut: its `sure` is of the picture, and its `wrong` are sentences for the person.
    if (typeof one !== 'object' || one === null || !('sure' in one) || !('data' in one) || 'said' in one) continue;
    const thing = one as Unsure;
    if (thing.sure !== undefined && !isBuiltOn(thing)) throw new Error(`${command}: “${thing.name ?? 'the thing'}” ${thing.unmeasured ? 'cannot be built on' : 'did not come out right'}: ${rimSaid(thing)}${placesOf(thing) ? `; ${placesOf(thing)}` : ''}. Mend it first: const m = maskOf(photo, thing), then m.without(m.flood([x, y])) for what does not belong to it and m.join(maskOf(photo, box).flood([x, y])) for what is missing, and give m here. Or go another way to the thing, by its colors.`);
  }
}
