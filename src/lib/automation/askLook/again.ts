/**
 * Before “Done”, once, for a result that nobody has looked at close yet: somebody who did not make it looks at the finished pictures,
 * or, where none was made, again at the photos an answer speaks of; each doubt is weighed once more. What is found goes back once,
 * for a program that starts again from the files as given, and the result with less in doubt is kept. Photoshop files are left to the
 * signs our own code finds (kit/signs.ts): their pictures may still show old words. The app and the runner that measures models both
 * call this.
 */
import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { lookAt, type Finished, type Looked } from './look';
import { pairOf } from './pairs';
import { lookAtTold, toldOf, type Told } from './told';
import { weighed } from './weighed';

export interface AgainJob<T extends { readonly outcome: ProgramBoxOutcome }> {
  /** Everything they said. */
  readonly wish: string;
  /** The names of all given files, and what the lists among them say. */
  readonly files: readonly string[];
  readonly lists: string;
  readonly first: T;
  /** What our own code found odd about the first, and its writer did not settle. */
  readonly kept: readonly string[];
  readonly signsIn: (outcome: ProgramBoxOutcome) => Promise<readonly string[]>;
  /** The finished pictures, each with what it is compared with. */
  readonly finished: (outcome: ProgramBoxOutcome) => Promise<readonly Finished[]>;
  readonly photo: (name: string) => Promise<Pixels | null>;
  /** Null when no answer came. */
  readonly ask: (question: Omit<ModelAsk, 'model'>) => Promise<string | null>;
  /** Writes and runs one more program; null when it came to nothing. */
  readonly anew: (doubt: string, close: Pixels | null) => Promise<T | null>;
}
export interface SeenAgain<T> {
  readonly one: T;
  readonly isAnew: boolean;
  readonly looks: readonly Looked[];
  readonly told: Told;
  /** What our own code still finds odd. */
  readonly signs: readonly string[];
  /** Pictures and photos that nobody looked at a second time. That is no doubt, and it is said. */
  readonly unseen: readonly string[];
}

const sayAgain = ({ looks, signs, told }: SeenAgain<unknown>): string => [
  'It ran to its end, but it does not reach the person yet. Somebody else looked at the result close up, before and now, and the person would send it back:',
  ...signs.map((sign) => `- ${sign}`), ...told.doubts.map(({ name, why }) => `- what you say of ${name}: ${why}`),
  ...looks.flatMap(({ doubts, name }) => (doubts ?? []).map(({ place, why }) => `- ${name}${place ? `, inside left ${place.box.left.toString()}, top ${place.box.top.toString()}, right ${place.box.right.toString()}, bottom ${place.box.bottom.toString()}` : ''}: ${why}`)),
  'Find out why your program left this, and cure the cause: a limit that was too strict or too loose, a box too small, an edge that needs a soft transition, a photo taken for something else. The files are as they were given; write the whole program anew and keep what was right.',
].join('\n');
const inDoubt = ({ looks, signs, told }: SeenAgain<unknown>): number => looks.filter(({ doubts }) => doubts === null || doubts.length > 0).length + signs.length + told.doubts.length + (told.unseen.length ? 1 : 0);
const picturesIn = ({ results }: ProgramBoxOutcome): number => results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop').length;

export async function lookAgain<T extends { readonly outcome: ProgramBoxOutcome }>({ anew, ask, files, finished, first, kept, lists, photo, signsIn, wish }: AgainJob<T>): Promise<SeenAgain<T>> {
  const see = async (one: T, signs: readonly string[], isAnew: boolean): Promise<SeenAgain<T>> => {
    const { answer, results } = one.outcome, names = results.map(({ name }) => name), pictures = await finished(one.outcome), photos = answer ? toldOf(files, answer, results, lists) : [];
    const [looks, told] = await Promise.all([
      Promise.all(pictures.map(async (made) => { const seen = await lookAt(wish, made, ask); return { ...seen, doubts: seen.doubts && await weighed(wish, made, seen.doubts, { files, others: names.filter((name) => name !== made.name) }, ask) }; })),
      photos.length && answer ? lookAtTold({ wish, answer, photos, lists, read: photo, ask }) : { doubts: [], unseen: [] },
    ]);
    const seen = new Set(looks.flatMap(({ doubts, name }) => (doubts ? [name] : [])));
    return { one, isAnew, looks, told, signs, unseen: [...results.flatMap(({ kind, name }) => (kind === 'picture' && !seen.has(name) ? [name] : [])), ...told.unseen] };
  };
  const best = await see(first, kept, false);
  // Where nobody could look there is nothing to tell its writer.
  if (!best.looks.some(({ doubts }) => doubts?.length) && !best.told.doubts.length && !best.signs.length) return best;
  const place = best.looks.flatMap(({ doubts }) => doubts ?? []).find((doubt) => doubt.place)?.place, second = await anew(sayAgain(best), place ? pairOf(place) : null);
  // Refused or asked instead: what it made first is more use to the person, with the doubt beside it.
  if (second?.outcome.answer?.did !== 'done' || picturesIn(second.outcome) < picturesIn(first.outcome)) return best;
  const now = await see(second, await signsIn(second.outcome), true);
  return inDoubt(now) < inDoubt(best) ? now : best;
}
