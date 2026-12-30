/** What a “Done” rests on: what was made of which file, what was left alone, who looked, and the places that are still in doubt, close. Data and words; how it is shown is for others. */
import type { Pixels } from '@/lib/automation/askChain/types';

import type { Looked } from './look';
import { pairOf } from './pairs';

export interface MadeFile { readonly name: string; readonly from: string | null; /** What our program measured, not what the model says. */ readonly change: string }
/** `looked`: a program opened it and made nothing of it. `unopened`: it was not opened at all. */
export interface LeftAlone { readonly name: string; readonly why: 'looked' | 'unopened' }
export interface StillInDoubt { readonly name: string; /** For the person. */ readonly why: string; /** Close, before on the left where there is a before; null when the doubt is about the whole picture. */ readonly picture: Pixels | null }
export interface DoneNote {
  readonly made: readonly MadeFile[];
  readonly left: readonly LeftAlone[];
  readonly doubts: readonly StillInDoubt[];
  /** Finished pictures nobody looked at closely: too many of them, or no clear answer. */
  readonly unseen: readonly string[];
  /** It was made anew once, because somebody would have sent the first one back. */
  readonly madeAnew: boolean;
  /** Under the answer: short sentences for the person. */
  readonly words: string;
}

const MOST_NAMES = 3;
const named = (names: readonly string[]): string => (names.length <= MOST_NAMES ? names.join(', ') : `${names.slice(0, MOST_NAMES).join(', ')} and ${(names.length - MOST_NAMES).toString()} more`);

/** What is in doubt, one line for each picture: the places first, and the whole only when no place says it better. */
export function doubtsOf(looks: readonly Looked[]): StillInDoubt[] {
  return looks.flatMap(({ doubts, name }) => {
    const all = doubts ?? [], close = all.filter(({ place }) => place !== null);
    return (close.length ? close : all).map(({ place, why }) => ({ name, why, picture: place && pairOf(place) }));
  });
}

export function doneNote({ given, looks, made, madeAnew, opened, pictures }: {
  readonly given: readonly string[]; readonly made: readonly MadeFile[]; readonly opened: ReadonlySet<string>; readonly looks: readonly Looked[]; /** Names of all finished pictures, looked at or not. */ readonly pictures: readonly string[]; readonly madeAnew: boolean;
}): DoneNote {
  // A collage comes from several: which of the opened files are in it is not known, so none of them is called left alone.
  const isFromSeveral = made.some(({ from, name }) => from === null && pictures.includes(name)), used = new Set(made.map(({ from }) => from)), left = given.filter((name) => !used.has(name) && !(isFromSeveral && opened.has(name))).map((name): LeftAlone => ({ name, why: opened.has(name) ? 'looked' : 'unopened' }));
  const doubts = doubtsOf(looks), seen = new Set(looks.flatMap(({ doubts: found, name }) => (found ? [name] : []))), unseen = pictures.filter((name) => !seen.has(name)), kept = (why: LeftAlone['why']): string[] => left.filter((one) => one.why === why).map(({ name }) => name);
  const words = [
    ...[...new Set(doubts.map(({ name }) => name))].map((name) => `Please look at ${name}: ${doubts.find((one) => one.name === name)!.why}`),
    unseen.length ? `Not checked closely: ${named(unseen)}.` : '',
    kept('looked').length ? `Read and left as they were: ${named(kept('looked'))}.` : '',
    kept('unopened').length ? `Not opened: ${named(kept('unopened'))}.` : '',
  ].filter(Boolean).join('\n');
  return { made, left, doubts, unseen, madeAnew, words };
}
