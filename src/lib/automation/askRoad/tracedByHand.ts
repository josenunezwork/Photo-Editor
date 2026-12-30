/**
 * The last way to a thing that no finder could cut out: the writer draws its outline from places read off a small picture, or
 * follows its edge with a rule of its own. Whatever its answer says, the person hears of it.
 */
import type { Memory, Step } from './passes';

/** A place, or a round one with its size. A box has four numbers and is none. */
const PLACE = /\[\s*-?\d+(?:\.\d+)?\s*(?:,\s*-?\d+(?:\.\d+)?\s*){1,2}\]/gu;
/** From four places on something is drawn: the corners of a card are enough. */
const DRAWN = 4;

/** `used`: the steps that this result was made with. `before`: those of the sentences before this one, which said it then; an outline that is drawn again is said again. */
export function tracedByHand(program: string, used: readonly Step[], { steps }: Pick<Memory, 'steps'>, before: ReadonlySet<Step> = new Set()): string | null {
  const done = used.filter(({ state }) => state === 'done'), wasCut = new Set(done.map(({ words }) => words));
  const refused = [...steps.values()].filter(({ state, tool, words }) => tool === 'cutOut' && state === 'refused' && !wasCut.has(words)).at(-1);
  if (!refused) return null;
  const no = `No cut-out tool could get ${refused.words}`, look = 'Look at the edge all the way around.';
  // Its own words beside the program are no part of it.
  if ((program.replaceAll(/^\s*\/\/.*$/gmu, '').match(PLACE) ?? []).length >= DRAWN) return `${no}, so its outline was drawn by hand. ${look}`;
  return done.length > 0 || before.has(refused) ? null : `${no}, so its edge was found without one. ${look}`;
}
