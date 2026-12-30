/** One photo that cannot be done is no reason to lose the others: of many photos the good ones are handed out, and the rest is named with what stood in the way. */
import type { Looked } from '@/lib/automation/askLook/look';
import { isPicture, namesOf, sourcesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { countNoun } from '@/lib/shell/copyFormat';

import type { Memory, Step } from './passes';

/** By file, the step that was refused there. */
export type Without = Map<string, Step | null>;
export const isMany = (files: readonly string[]): boolean => files.filter(isPicture).length > 1;

const REASON = { cutOut: 'could not be cut out cleanly', clear: 'could not be taken away cleanly', imagine: 'needs a picture that an image model draws' } as const;
const thingOf = (words: string): string => words.split(/[,;:(]|\s(?:with|without|and|including|that|which|not)\s/iu, 1)[0]!.trim();
const whyOf = (step: Step | null): string => (step ? step.tool === 'cutOut' ? `${thingOf(step.words)} ${REASON.cutOut}` : step.tool === 'clear' ? `what was to go ${REASON.clear}` : `it ${REASON.imagine}` : 'it did not work there');
/** The outcome without all that rests on those photos, in words that are true of what is left; null when nothing is, or when nobody can tell what was made of what. */
export function withoutThem(outcome: ProgramBoxOutcome, files: readonly string[], without: Without): ProgramBoxOutcome | null {
  const { answer, results } = outcome, photos = files.filter(isPicture);
  if (answer?.did !== 'done' || !without.size || without.has('')) return null;
  const from = sourcesOf(results.map(({ name }) => name), photos), left = results.filter((one) => { const source = 'from' in one && typeof one.from === 'string' ? one.from : from(one.name); return source !== null && !without.has(source); });
  if (!left.some(({ kind }) => kind === 'picture')) return null;
  const done = new Set(left.map(({ name }) => from(name))).size, named = [...without].map(([name, step]) => `${name}, because ${whyOf(step)}`).join('; ');
  return { ...outcome, results: left, answer: { ...answer, say: `Done for ${countNoun(done, 'photo')}. Not done: ${named}. ${without.size === 1 ? 'That photo is as it was. Ask for it' : 'Those photos are as they were. Ask for them'} alone, or cut the thing out there with Quick Selection (Q).` } };
}

const ALL = /\b(?:all|every\w*|each|these|those|them|both|whole)\b/iu;
const stem = (name: string): string => name.split('/').at(-1)!.replace(/\.[^.]*$/u, '');
/** Photos of which nothing was made though the wish is about all of them, and the answer does not name them. `isAgain`: it is not the first program, and may have mended only one photo. */
export function unmadeIn(wish: string, files: readonly string[], { answer, results }: ProgramBoxOutcome, isAgain = false): Looked[] {
  const photos = files.filter(isPicture), pictures = results.filter(({ kind }) => kind === 'picture');
  if (photos.length < 3 || !ALL.test(wish) || answer?.did !== 'done') return [];
  const from = sourcesOf(pictures.map(({ name }) => name), photos), made = new Set(pictures.map(({ name }) => from(name)));
  // One sheet of them all, or a few that were picked: then it was not one for each.
  if ((made.size * 2 <= photos.length && !isAgain) || made.has(null)) return [];
  return photos.filter((name) => !made.has(name) && !answer.say.includes(stem(name))).map((name) => ({ name, doubts: [{ place: null, why: 'There is no finished picture of this photo.', isMissed: true }], close: { places: [], isPair: false, ground: null } }));
}
export const unmadeSaid = (unmade: readonly Looked[]): string => (unmade.length ? `- Nothing was made of ${namesOf(unmade.map(({ name }) => name))}, though they asked for all: make it, or let \`answer\` name each of them and say why not.` : '');

/** Whether one of these was refused in this wish at all: else the fault is the program's, and leaving a photo out mends nothing. */
export const isRefusedIn = ({ steps }: Memory): boolean => [...steps.values()].some(({ state }) => state === 'refused');
