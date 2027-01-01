/**
 * The best that a wish has come to so far, and by what it may be replaced. A program after a look often makes only the one picture again
 * that was sent back, or ends in a no for one photo: the good pictures of the other photos are not lost with that. And what somebody
 * says of one picture is held against the steps of that picture alone, in the place where they worked.
 */
import type { Box, Size } from '@/lib/automation/askChain/types';
import type { Doubt, Finished, Looked } from '@/lib/automation/askLook/look';
import { inPhoto } from '@/lib/automation/askLook/partOf';
import { isPicture, namesIn, namesOf, sourcesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { signsOf } from '@/lib/automation/programBox/seenWords';
import { countNoun } from '@/lib/shell/copyFormat';

import { isBetterThanNo } from './bestLeft';
import { isStepOf } from './neverOut';
import type { Step } from './passes';

/** A result that was looked at. */
export interface Judgement {
  readonly program: string;
  /** Of its program, as the writer knows it. */
  readonly number: number;
  readonly outcome: ProgramBoxOutcome;
  /** As it came, before anything was mended in it. */
  readonly ran: ProgramBoxOutcome;
  readonly looks: readonly Looked[];
  /** What `clear` filled for it. */
  readonly filled: readonly Step[];
  /** The steps it was made with. */
  readonly used: readonly Step[];
  /** Its pictures with nothing left on them. */
  readonly emptied: ReadonlySet<string>;
  /** And those on which nothing was done. */
  readonly untouched: ReadonlySet<string>;
  /** Pictures of an earlier program that it holds, too, with that program. */
  readonly programOf: ReadonlyMap<string, string>;
}
/** One finished picture and what was said of it. */
export interface SeenOne { readonly finished: Finished; readonly looked: Looked }
/** Only what a result is and what was seen of it, as the desk keeps it. */
export interface Bare { readonly looks: readonly Looked[]; readonly outcome: ProgramBoxOutcome; readonly used?: readonly Step[] }

const picturesIn = ({ results }: ProgramBoxOutcome): string[] => results.flatMap(({ kind, name }) => (kind === 'picture' ? [name] : []));
const isMissedWhole = ({ doubts }: Looked): boolean => doubts?.some(({ isMissed, place }) => isMissed && !place) ?? false;

/** The photos whose pictures are not among those that are left. */
export function goneIn(all: ProgramBoxOutcome, left: ProgramBoxOutcome, files: readonly string[]): ReadonlySet<string> {
  const from = sourcesOf(all.results, files.filter(isPicture)), stay = new Set(picturesIn(left).map(from));
  return new Set(picturesIn(all).flatMap((name) => { const source = from(name); return source === null || stay.has(source) ? [] : [source]; }));
}
/** The steps without those that worked only on photos whose pictures were left out: of these nothing is told. A thing that was cut out of another photo and laid into this one is no such step. */
export const stepsIn = (steps: readonly Step[], files: readonly string[], gone: ReadonlySet<string>): readonly Step[] => (gone.size ? steps.filter((step) => { const own = files.filter((file) => isStepOf(step, file)); return !own.length || own.some((file) => !gone.has(file)); }) : steps);

/** The same result with the good pictures of all photos that it made nothing of, each with its look. Only where every name says which photo it is of. */
export function withOthers<S extends { readonly finished: Pick<Finished, 'name'>; readonly looked: Looked }>(one: Judgement, seen: readonly S[], old: { readonly one: Judgement; readonly seen: readonly S[] } | null, files: readonly string[]): { readonly one: Judgement; readonly seen: readonly S[] } {
  const photos = files.filter(isPicture), { answer, results } = one.outcome, names = picturesIn(one.outcome), same = { one, seen };
  if (!old || photos.length < 2 || answer?.did !== 'done' || !names.length || [...results, ...old.one.outcome.results].some(({ kind }) => kind === 'layer')) return same;
  const before = picturesIn(old.one.outcome), from = sourcesOf(results, photos), was = sourcesOf(old.one.outcome.results, photos), made = new Set(names.map(from));
  if (made.has(null) || before.some((name) => was(name) === null)) return same;
  const missing = before.filter((name) => !made.has(was(name)) && !names.includes(name)), isBad = (name: string): boolean => old.one.emptied.has(name) || old.one.looks.some((look) => look.name === name && isMissedWhole(look));
  const kept = new Set(missing.filter((name) => !isBad(name))), left = missing.filter(isBad), sources = [...new Set([...kept].map((name) => was(name)!))];
  if (!missing.length) return same;
  const words = [answer.say, ...(kept.size ? [`${kept.size === 1 ? 'The picture' : 'The pictures'} of ${namesOf(sources, 5)} ${kept.size === 1 ? 'is' : 'are'} from the try before.`] : []), ...(left.length ? [`Left out, because it was not right: ${namesOf(left, 5)}.`] : [])];
  // What the kit doubted of a picture that stays is still so. What it says only of photos that were made again, or whose picture was left out, is over.
  const over = new Set([...names, ...before.filter((name) => !kept.has(name)).flatMap((name) => [name, was(name)!]), ...[...made].map((name) => name!)].filter((name) => !kept.has(name) && !sources.includes(name)));
  const stays = signsOf(old.one.outcome.printed).filter((sign) => { const of = namesIn(sign, [...photos, ...before, ...names]); return !of.length || of.some((name) => !over.has(name)); }), printed = [...new Set([one.outcome.printed, ...(kept.size ? stays : [])])].filter(Boolean).join('\n');
  const others = old.seen.filter(({ finished }) => kept.has(finished.name)), more = (steps: readonly Step[], own: readonly Step[]): Step[] => [...new Set([...own, ...steps.filter((step) => sources.some((source) => isStepOf(step, source)))])], join = (own: ReadonlySet<string>, all: ReadonlySet<string>): ReadonlySet<string> => new Set([...own, ...[...all].filter((name) => kept.has(name))]);
  return {
    seen: [...seen, ...others],
    one: {
      ...one, outcome: { ...one.outcome, answer: { ...answer, say: words.join(' ') }, printed, results: [...results, ...old.one.outcome.results.filter(({ name }) => kept.has(name))] }, looks: [...one.looks, ...others.map(({ looked }) => looked)],
      filled: more(old.one.filled, one.filled), used: more(old.one.used, one.used), emptied: join(one.emptied, old.one.emptied), untouched: join(one.untouched, old.one.untouched),
      programOf: new Map([...one.programOf, ...[...kept].map((name) => [name, old.one.programOf.get(name) ?? old.one.program] as const)]),
    },
  };
}

const judged = ({ looks, outcome, used = [] }: Bare): Judgement => ({ program: '', number: 0, outcome, ran: outcome, looks, filled: [], used, emptied: new Set(), untouched: new Set(), programOf: new Map() });
/** The same at the desk, where a finish often hands in only the one picture that was sent back. */
export function besideOthers<T extends Bare>(later: T, old: Bare | null | undefined, files: readonly string[]): T {
  if (!old) return later;
  const own = judged(later), { one } = withOthers(own, [], { one: judged(old), seen: old.looks.map((looked) => ({ finished: { name: looked.name }, looked })) }, files);
  return one === own ? later : { ...later, outcome: one.outcome, looks: one.looks, used: one.used };
}

/** Whether good pictures would go with the older result, because no name says whose place the newer ones take. A sheet of all photos that is made again takes the place of what lay beside it. */
export function losesGood(one: Bare, old: Bare, files: readonly string[]): boolean {
  const photos = files.filter(isPicture), names = picturesIn(one.outcome), before = picturesIn(old.outcome);
  if (photos.length < 2 || names.length >= before.length) return false;
  const was = sourcesOf(old.outcome.results, photos), isBad = (name: string): boolean => old.looks.some((look) => look.name === name && isMissedWhole(look)), good = before.filter((name) => !names.includes(name) && !isBad(name));
  // Which is told apart from a mended one of several by the names of the others: those say their photo.
  const isSheet = before.some((name) => was(name) === null && isBad(name)) && good.every((name) => was(name) !== null), from = sourcesOf(one.outcome.results, photos), made = new Set(names.map(from));
  return good.some((name) => { const source = was(name); return source === null || made.has(null) || !made.has(source); }) && !isSheet;
}

/** The older picture that a new one is to be better than. */
export function olderOf<T extends { readonly name: string }>(name: string, now: readonly { readonly name: string }[], old: readonly T[], files: readonly string[], /** The results that they are. */ made: { readonly now: readonly ProgramBoxResult[]; readonly old: readonly ProgramBoxResult[] }): T | undefined {
  const same = old.find((one) => one.name === name), photos = files.filter(isPicture);
  if (same || photos.length < 2) return same ?? old[now.findIndex((one) => one.name === name)];
  const source = sourcesOf(made.now, photos)(name), was = sourcesOf(made.old, photos);
  return (source === null ? undefined : old.find((one) => was(one.name) === source)) ?? (old.length === now.length ? old[now.findIndex((one) => one.name === name)] : undefined);
}

/**
 * What is handed out beside a no or a question that ended the work: the pictures that are what was asked for, each by itself. The others and
 * the photos nobody made are named with that no. Null when it is the better answer: no picture is left, or nobody can tell them apart.
 */
export function besideNo<T extends { readonly looks: readonly Looked[]; readonly outcome: ProgramBoxOutcome }>(one: Judgement, no: string, files: readonly string[], endOf: (one: Judgement, also: ReadonlyMap<string, string>) => T): T | null {
  const names = new Set(picturesIn(one.outcome)), isAlone = isBetterThanNo(one.looks), missed = isAlone ? [] : one.looks.filter(isMissedWhole).map(({ name }) => name);
  if (!isAlone && (files.filter(isPicture).length < 2 || one.outcome.results.some(({ kind }) => kind === 'layer'))) return null;
  const held = new Map(missed.filter((name) => names.has(name)).map((name) => [name, no])), unmade = missed.filter((name) => !names.has(name)), end = endOf(one, held), { answer, results } = end.outcome;
  if (answer?.did !== 'done') return null;
  if (!unmade.length) return end;
  const say = held.size || results.length < one.outcome.results.length ? `${answer.say} Not done: ${namesOf(unmade, 5)}.${held.size ? '' : ` ${no}`}` : `Done for ${countNoun(names.size, 'picture')}. Not done: ${namesOf(unmade, 5)}. ${no}`;
  return { ...end, looks: end.looks.filter(({ name }) => !unmade.includes(name)), outcome: { ...end.outcome, answer: { ...answer, say: say.trim() } } };
}

/** Where a doubt lies, and in a picture of which size: after a crop a place of the picture is another one in the photo, and a step knows the one or the other. */
export const withPlaces = (looked: Looked, { now, part }: Finished, photo: Size | undefined): Looked => ({ ...looked, doubts: looked.doubts && looked.doubts.map((doubt) => (doubt.place ? { ...doubt, place: { ...doubt.place, on: now, ...(part && photo ? { was: inPhoto(doubt.place.box, part), wasOn: photo } : {}) } } : doubt)) });

/** So much of the smaller of two boxes lies in the other one: the box of a look is often larger than a stamp, seldom exact, and half outside when the fault is the edge of the filling. */
const SAME = 0.3;
const isSamePlace = (one: Box, other: Box): boolean => {
  const area = ({ bottom, left, right, top }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top);
  return area({ left: Math.max(one.left, other.left), top: Math.max(one.top, other.top), right: Math.min(one.right, other.right), bottom: Math.min(one.bottom, other.bottom) }) >= SAME * Math.max(1, Math.min(area(one), area(other)));
};
/** Whether a doubt lies where the step worked. In a picture of another size the same numbers are another place. */
export function isIn({ at, made, places }: Step, { place }: Doubt): boolean {
  if (!place) return false;
  // A program may crop first and fill then, or the other way round.
  const picture = made && 'picture' in made ? made.picture : null, there = [{ box: place.box, on: place.on }, ...(place.was ? [{ box: place.was, on: place.wasOn }] : [])].filter(({ on }) => !on || !picture || (on.width === picture.width && on.height === picture.height));
  return (places?.length ? places : at ? [at] : []).some((one) => there.some(({ box }) => isSamePlace(one, box)));
}
/** The looks at pictures of the photo that the step worked on. Where nobody can say which photo that is, only that of a picture that is alone, or any (`orUnknown`). */
export function looksOf(step: Step, looks: readonly Looked[], files: readonly string[], made: readonly ProgramBoxResult[], orUnknown = false): readonly Looked[] {
  const photos = files.filter(isPicture), from = sourcesOf(made, photos), own = photos.filter((photo) => isStepOf(step, photo));
  return photos.length < 2 ? looks : looks.filter(({ name }) => { const source = from(name); return source !== null && own.length && !own.includes(source) ? false : orUnknown || looks.length === 1 || (source !== null && own.length === 1); });
}
