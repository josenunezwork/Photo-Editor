/**
 * What they asked for and somebody found not done, decided by the large model step by step. It has a page of its own: who decides
 * about edges (edges.ts) finds a crooked thing without a flaw, for its edge is clean.
 */
import { view } from '@/lib/automation/askChain/shown';
import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';

import { AGAIN } from './cutsOnly';
import type { Answered, Doubt, Finished } from './look';
import { pairOf } from './pairs';

export const STEPS_PAGE = `A program did a job for a person who runs a small shop, often one of several steps: cut out, straighten, a new ground or color, words, a size. A checker went through the finished picture step by step and says that the steps below are not done, or only in part. Some of these remarks are wrong. You decide each of them: the person gets the picture right away, or the program goes back to work.

You see what the person gave, then the finished picture, then for some remarks the place they speak of, close. For each remark look yourself, first at the whole finished picture, then at the place:
"see": what is really there, for the person: one plain sentence of at most 20 words that says what and where. No words of the checker.
"done" is false when a step is plainly not done, done only in part, or spoiled by a later one:
- what should be straight still leans or lies aslant; what should be gone is still there, or a piece, a shadow or a patch of it
- a part kept its old color, or something took the new color that should not have it
- a word is missing, wrong, cut off, too small to read, hardly to be told from its ground, or lies over the thing for sale
- a thing they want whole is cut off, or one of several is missing, or a name stands at the wrong one
"done" is true when
- the step is done as the person would take it, or the remark asks for something they never spoke of
- it is a matter of taste: how much room there is, where exactly a thing or a word stands, how strong a shadow or a light is
- it is about what no picture shows: the name or kind of a file, a size in pixels
- it is about squares of gray and white: so a clear ground is shown to you, and the file itself has none
- the photo as given shows it in the same way, and they did not speak of it.

Answer with one JSON object and nothing else:
{"steps": [{"see": "…", "done": true or false}, … one for each remark, in order]}`;

/** The engine takes twelve pictures; close ones of so many remarks go along. */
const MOST_CLOSE = 4, WHOLE = 1000;

/** Those that hold, in the words of the one who decided, and what the others were answered. All of them when there is no clear answer. */
export async function missedSteps(wish: string, { before, besides, given, name, now }: Finished, missed: readonly Doubt[], ask: (question: Omit<ModelAsk, 'model'>) => Promise<string | null>, isCuts = false): Promise<{ readonly doubts: readonly Doubt[]; readonly answered: readonly Answered[] }> {
  if (!missed.length) return { doubts: missed, answered: [] };
  const from = before ?? given, pictures: Pixels[] = [...(from ? [view(from, '', undefined, WHOLE).pixels] : []), view(now, '', undefined, WHOLE).pixels], told = [...(from ? [before ? 'what they gave' : 'what they gave, small, on one sheet'] : []), 'the finished picture'].map((one, n) => `Picture ${(n + 1).toString()}: ${one}.`);
  let close = 0;
  const lines = missed.map(({ place, why }, n) => {
    if (!place || close >= MOST_CLOSE) return `${(n + 1).toString()}. ${why}`;
    close += 1; pictures.push(pairOf(place));
    return `${(n + 1).toString()}. ${why} (picture ${pictures.length.toString()}: its place, close${place.before ? ', as given on the left, now on the right' : ''})`;
  });
  const answer = await ask({ for: 'result', page: isCuts ? `${STEPS_PAGE}\n\n${AGAIN}` : STEPS_PAGE, pictures, words: `The person said: ${quoted(wish)}\n\n${told.join(' ')} It is “${name}”.${besides ? `\n\n${besides}` : ''}\n\nThe remarks:\n${lines.join('\n')}` });
  let said: unknown = null;
  try { const raw: unknown = JSON.parse(answer!.slice(answer!.indexOf('{'), answer!.lastIndexOf('}') + 1)); said = isRecord(raw) ? raw.steps : null; } catch { /* No clear answer. */ }
  if (!Array.isArray(said) || said.length !== missed.length || !said.every((one): one is Record<string, unknown> => isRecord(one) && typeof one.done === 'boolean')) return { doubts: missed, answered: [] };
  // Who sees our squares takes them for a ground now and then; the file has none.
  const all = said, isSquares = (see: unknown): boolean => typeof see === 'string' && /\bgr[ae]y(?: and |[ -])white check|\bchecker(?:board|ed) (?:back)?ground/iu.test(see) && now.data.some((one, n) => n % 4 === 3 && one < 8);
  const doubts: Doubt[] = [], answered: Answered[] = [];
  for (const [n, doubt] of missed.entries()) {
    const { again, done, see } = all[n]!, seen = typeof see === 'string' ? see.trim().slice(0, 240) : '';
    // Who takes a remark back says what is there instead; without that it stands.
    if ((done && seen) || isSquares(see)) answered.push({ why: doubt.why, instead: seen });
    else doubts.push({ ...doubt, why: done ? doubt.why : seen || doubt.why, ...(isCuts && again === 'no' ? { isSlight: true as const } : {}) });
  }
  return { doubts, answered };
}
