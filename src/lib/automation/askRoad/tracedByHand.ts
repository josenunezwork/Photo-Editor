/**
 * The last way to a thing that no finder could cut out: the writer draws its outline from places read off a small picture, or
 * follows its edge with a rule of its own. Whatever its answer says, the person hears of it.
 */
import type { Memory, Step } from './passes';

/** A place, or a round one with its size. A box has four numbers and is none. */
const PLACE = /\[\s*-?\d+(?:\.\d+)?\s*(?:,\s*-?\d+(?:\.\d+)?\s*){1,2}\]/gu;
/** From four places on something is drawn: the corners of a card are enough. */
const DRAWN = 4;

/** The word that names it: “the hand holding the jar” → “hand”. */
const nounOf = (words: string): string => /[\p{L}\p{N}-]+$/u.exec(words.toLowerCase().split(/[,;:(]|\s(?:with|without|and|including|that|which|not|of|on|in|at|from|behind|beside|under|over|around|near|\p{L}+ing)\s/u, 1)[0]!.trim())?.[0] ?? '';
/** Up to four words, none of which begins another thing. */
const UP_TO = String.raw`(?:(?!(?:from|off|that|which|of|on|in|at|behind|beside|under|over|around|\p{L}+ing)\b)[\p{L}\p{N}-]+[,\s]+){0,4}?`;
/** Whether one of the sentences says that this thing goes. */
function isGone(words: string, said: readonly string[]): boolean {
  const noun = nounOf(words).replace(/s$/u, '');
  if (noun.length < 3) return false;
  const goes = new RegExp(`\\b(?:remov(?:e|es|ing)|eras(?:e|es|ing)|delet(?:e|es|ing)|without|rid of|tak(?:e|es|ing) (?:away|out|off))\\s+${UP_TO}${noun}|\\btak(?:e|es|ing)\\s+${UP_TO}${noun}s?\\s+(?:[\\p{L}]+\\s+){0,2}?(?:away|out|off)\\b`, 'iu');
  return said.some((one) => goes.test(one));
}

/** `used`: the steps that this result was made with. `before`: those of the sentences before this one, which said it then; an outline that is drawn again is said again. */
export function tracedByHand(wish: string, program: string, used: readonly Step[], { steps }: Pick<Memory, 'steps'>, before: ReadonlySet<Step> = new Set()): { readonly step: Step; readonly why: string } | null {
  // Its own words beside the program are no part of it.
  const code = program.replaceAll(/^\s*\/\/.*$/gmu, ''), done = used.filter(({ state }) => state === 'done'), wasCut = new Set(done.map(({ words }) => words)), said = [wish, ...done.flatMap(({ tool, words }) => (tool === 'imagine' ? [words] : []))];
  // An outline that goes into `clear` is of something that is taken away. `clear` takes nothing that `traced` made, so what that drew stays.
  const isClearing = /\b(?:clear|away)\s*\(/u.test(code), stays = [...code.matchAll(/\btraced\s*\([^,()]+,\s*(['"`])(.+?)\1/gu)].map(([, , words]) => nounOf(words!));
  const refused = [...steps.values()].filter(({ state, tool, words }) => tool === 'cutOut' && state === 'refused' && !wasCut.has(words) && !isGone(words, said) && (!isClearing || stays.includes(nounOf(words)))).at(-1);
  if (!refused) return null;
  const no = `No cut-out tool could get ${refused.words}`, look = 'Look at the edge all the way around.';
  if ((code.match(PLACE) ?? []).length >= DRAWN) return { step: refused, why: `${no}, so its outline was drawn by hand. ${look}` };
  return done.length > 0 || before.has(refused) ? null : { step: refused, why: `${no}, so its edge was found without one. ${look}` };
}
