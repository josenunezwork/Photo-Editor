/** The last way to a thing that no finder could cut out: the writer draws its outline from places read off a small picture. Whatever its answer says, the person hears of it. */
import type { Memory, Step } from './passes';

/** So many places in a row are an outline; a box, a frame or a line of text has fewer. */
const OUTLINE = /(?:\[\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\]\s*,?\s*){6,}/u;

/** `used`: the steps that this result was made with. */
export function tracedByHand(program: string, used: readonly Step[], { steps }: Pick<Memory, 'steps'>): string | null {
  if (used.some(({ state, tool }) => tool === 'cutOut' && state === 'done') || !OUTLINE.test(program)) return null;
  const refused = [...steps.values()].filter(({ state, tool }) => tool === 'cutOut' && state === 'refused').at(-1);
  return refused ? `No cut-out tool could get ${refused.words}, so its outline was drawn by hand. Look at the edge all the way around.` : null;
}
