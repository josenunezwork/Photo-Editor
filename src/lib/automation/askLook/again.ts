/**
 * Before “Done”, once, for a result that nobody has looked at close yet: somebody who did not make it looks at the finished pictures,
 * or, where none was made, again at the photos an answer speaks of; each doubt is weighed once more. What is found goes back once,
 * for a program that starts again from the files as given, and the result with less in doubt is kept. What code made, Photoshop files,
 * names, lists and numbers, is checked a second way (checked.ts); the pictures of Photoshop files may still show old words. When the
 * mend did not settle it, the next model writes once; two that come to the same without a word of each other settle it, too. What is
 * in doubt after that is told. The app and the runner that measures models both call this.
 */
import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import type { Who } from '@/lib/automation/program/writeProgram';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';

import { checkByCode, isByFacts, isForCode, type Fault } from './checked';
import { lookAt, type Finished, type Looked } from './look';
import { pairOf } from './pairs';
import { lookAtTold, toldOf, type Told } from './told';
import { weighed } from './weighed';

type Made = { readonly outcome: ProgramBoxOutcome; readonly program: string };
export interface AgainJob<T extends Made> {
  /** Everything they said. */
  readonly wish: string;
  /** The names of all given files, and what the lists among them say. */
  readonly files: readonly string[];
  readonly lists: string;
  readonly first: T;
  /** What our own code found odd about the first, and its writer did not settle. */
  readonly kept: readonly string[];
  /** What our own code tells of a result: what changed, and at the end what is odd about it (`signsOf`). */
  readonly cameOut: (outcome: ProgramBoxOutcome) => Promise<string>;
  /** What it tells of the files as given, every word in several Photoshop files with it. */
  readonly about: () => Promise<string>;
  /** The finished pictures, each with what it is compared with. */
  readonly finished: (outcome: ProgramBoxOutcome) => Promise<readonly Finished[]>;
  readonly photo: (name: string) => Promise<Pixels | null>;
  /** Null when no answer came. */
  readonly ask: (question: Omit<ModelAsk, 'model'>) => Promise<string | null>;
  /** The large model, asked about each finished picture as a whole, and about faults that the small one found in what code made. */
  readonly decide: (question: Omit<ModelAsk, 'model'>) => Promise<string | null>;
  /** The look that what a photo tool had a hand in gets on the road, with all of its edges and the large model on what is suspected (askRoad/overLook.ts); null for a result that no such tool made. What it says is weighed already. */
  readonly over?: (one: T, made: Finished, pictures: number) => Promise<Looked> | null;
  /** Writes and runs one more program; null when it came to nothing. */
  readonly anew: (from: T, doubt: string, close: Pixels | null, who: Who) => Promise<T | null>;
}
export interface SeenAgain<T> {
  readonly one: T;
  readonly isAnew: boolean;
  readonly looks: readonly Looked[];
  readonly told: Told;
  /** Faults in what code made, found by one and confirmed by another. */
  readonly checked: readonly Fault[];
  /** What our own code still finds odd. */
  readonly signs: readonly string[];
  /** What nobody looked at or checked a second time. That is no doubt, and it is said. */
  readonly unseen: readonly string[];
}

const sayAgain = ({ checked, looks, signs, told }: SeenAgain<unknown>): string => [
  'It ran to its end, but it does not reach the person yet. Somebody else looked at the result close up, before and now, and the person would send it back:',
  ...signs.map((sign) => `- ${sign}`), ...checked.map(({ name, why }) => `- ${name}: ${why}`), ...told.doubts.map(({ name, why }) => `- what you say of ${name}: ${why}`),
  ...looks.flatMap(({ doubts, name }) => (doubts ?? []).map(({ isFaint, place, why }) => `- ${name}${place ? `, inside left ${place.box.left.toString()}, top ${place.box.top.toString()}, right ${place.box.right.toString()}, bottom ${place.box.bottom.toString()}` : ''}${isFaint ? ', slight' : ''}: ${why}`)),
  'Find out why your program left this, and cure the cause: a limit that was too strict or too loose, a box too small, an edge that needs a soft transition, a photo taken for something else, a row or an exception left out. The files are as they were given; write the whole program anew and keep what was right.',
].join('\n');
/** What is told and begins nothing is no reason to write anew, nor to keep the one before. */
const isHeld = ({ doubts }: Looked): boolean => doubts?.some(({ isFaint }) => !isFaint) ?? false;
const inDoubt = ({ checked, looks, signs, told }: SeenAgain<unknown>): number => looks.filter((one) => one.doubts === null || isHeld(one)).length + signs.length + checked.length + told.doubts.length + (told.unseen.length ? 1 : 0);
const picturesIn = ({ results }: ProgramBoxOutcome): number => results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop').length;

/** Two results are the same when a person would have the same files and the same answer; what the reply says around it may differ. */
function isSame(a: ProgramBoxOutcome, b: ProgramBoxOutcome): boolean {
  const alike = (one: Uint8Array, other: Uint8Array): boolean => one.byteLength === other.byteLength && one.every((byte, at) => byte === other[at]);
  const bare = (value: unknown): string => JSON.stringify(Array.isArray(value) ? value.map((one) => JSON.stringify(one)).sort() : value ?? null);
  if (a.answer?.did !== b.answer?.did || a.results.length !== b.results.length || bare(a.answer?.value) !== bare(b.answer?.value)) return false;
  if (a.results.length === 0) return a.answer?.value !== null && a.answer?.value !== undefined;
  const left = [...b.results];
  return a.results.every((one) => {
    const at = left.findIndex((other) => other.kind === one.kind && !one.packed && !other.packed && (one.kind === 'move' && other.kind === 'move' ? one.from === other.from && one.name === other.name : alike(one.bytes, other.bytes)));
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
}

export async function lookAgain<T extends Made>({ about, anew, ask, cameOut, decide, files, finished, first, kept, lists, over, photo, wish }: AgainJob<T>): Promise<SeenAgain<T>> {
  let given: Promise<string> | null = null;
  const see = async (one: T, isAnew: boolean): Promise<SeenAgain<T>> => {
    const { answer, results } = one.outcome, names = results.map(({ name }) => name), pictures = await finished(one.outcome), photos = answer && !isByFacts(one.program, files) ? toldOf(files, answer, results, lists) : [], isCode = isForCode(wish, files, one.outcome), words = isAnew || isCode ? await cameOut(one.outcome) : '';
    const [looks, told, checked] = await Promise.all([
      Promise.all(pictures.map(async (made) => { const whole = over?.(one, made, pictures.length); if (whole) return whole; const seen = await lookAt(wish, made, ask, undefined, decide); return seen.doubts ? { ...seen, ...await weighed(wish, made, seen.doubts, { files, others: names.filter((name) => name !== made.name) }, ask) } : seen; })),
      photos.length && answer ? lookAtTold({ wish, answer, photos, lists, read: photo, ask }) : { doubts: [], unseen: [] },
      isCode ? (given ??= about()).then((of) => checkByCode({ wish, files, lists, about: of, cameOut: words, outcome: one.outcome, ask, decide })) : [],
    ]);
    const seen = new Set(looks.flatMap(({ doubts, name }) => (doubts ? [name] : [])));
    return { one, isAnew, looks, told, checked: checked ?? [], signs: isAnew ? signsOf(words).map(signForPerson) : kept, unseen: [...results.flatMap(({ kind, name }) => (kind === 'picture' && !seen.has(name) ? [name] : [])), ...told.unseen, ...(checked === null ? (results.length ? names.filter((_, n) => results[n]!.kind !== 'picture') : ['the answer']) : [])] };
  };
  let best = await see(first, false);
  const all = [best];
  for (const who of ['small', 'large'] as const) {
    // Where nobody could look there is nothing to tell its writer.
    if (!best.looks.some(isHeld) && !best.told.doubts.length && !best.signs.length && !best.checked.length) return best;
    // Pictures have had their mend: what eyes doubt in one is told, and no other model draws it better in code. Nor is a sentence worth the price.
    if (who === 'large' && !best.told.doubts.length && best.checked.every(({ isReply }) => isReply)) return best;
    const place = best.looks.flatMap(({ doubts }) => doubts ?? []).find(({ isFaint, place: at }) => at && !isFaint)?.place, next = await anew(best.one, sayAgain(best), place ? pairOf(place) : null, who);
    // Refused or asked instead: what it made first is more use to the person, with the doubt beside it.
    if (next?.outcome.answer?.did !== 'done' || picturesIn(next.outcome) < picturesIn(first.outcome)) continue;
    const twin = all.find(({ one }) => isSame(one.outcome, next.outcome));
    // The next model knew the doubt and came to the same: that settles it. The first one only insists.
    if (twin && who === 'large') return { ...twin, told: { ...twin.told, doubts: [] }, checked: [] };
    if (twin) continue;
    // A look at the mend that broke off says nothing: what was found in the one before stays told.
    const now = await see(next, true).catch(() => null);
    if (!now) continue;
    all.push(now);
    if (inDoubt(now) < inDoubt(best) || (who === 'large' && inDoubt(now) === inDoubt(best))) best = now;
  }
  return best;
}
