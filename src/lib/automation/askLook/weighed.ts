/**
 * Whoever looks for faults finds some in two of five good pictures. So what was said of a finished picture is weighed once more by
 * one who sees the given and the finished picture, the place close, and what else was made, and who is told that many such remarks are wrong.
 */
import { MOST_EDGE, view } from '@/lib/automation/askChain/shown';
import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import { namesOf } from '@/lib/automation/programBox/manyNames';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';
import { dimensionText } from '@/lib/shell/copyFormat';

import type { Answered, Doubt, Finished } from './look';
import { pairOf } from './pairs';

export const WEIGH_PAGE = `A program made a picture for a person who runs a small shop. A checker who hunts for faults made remarks about it, and about half of such remarks are wrong. You decide which ones hold, so that the person is neither bothered for nothing nor handed a bad picture.

For each remark look at the pictures yourself, first at the place it speaks of:
"see": what is really there, one short plain sentence for the person, without the words of the checker. Where the remark holds, it names what is wrong and where; where it does not, it says what is there instead, or why that is as it should be.
"holds": true only when it is plainly there, came with the program's work, and the person would send the picture back for it: a rest of what should be gone, a ring, a hard line or patch where something was, a strip along a side, a ground that should be white or clear and is not, a thing cut off, turned the wrong way or missing, something they asked for that was not done.
"holds" is "slight" when it is there and came with the program's work, but one has to look for it, and most people would keep the picture.
"holds" is false when
- what they gave shows it in the same way, or it is what they asked for or comes with it
- it is a matter of taste: room around a thing, how it is arranged, a size or a place they did not speak of
- it misses something that is in one of the other results: each result may hold one part of the wish
- it is about gray and white squares, or a plain ground close up, behind a thing cut free: they are how a see-through ground is shown to you
- it looks for words in the picture that are only the name of a file
- it is not there.

Answer with one JSON object and nothing else:
{"remarks": [{"see": "…", "holds": true, "slight" or false}, … one for each remark, in order]}`;

const MOST_REMARKS = 6, MOST_CLOSE = 4;
type Question = Omit<ModelAsk, 'model'>;

/** The doubts that hold, in the words of the second one, and those that do not, with what is there instead. All of them hold when there is no clear answer. */
export async function weighed(wish: string, finished: Pick<Finished, 'before' | 'given' | 'name' | 'now' | 'turned'>, doubts: readonly Doubt[], { files, others }: { /** What the person gave. */ readonly files: readonly string[]; /** What else was made. */ readonly others: readonly string[] }, ask: (question: Question) => Promise<string | null>): Promise<{ readonly doubts: readonly Doubt[]; readonly answered: readonly Answered[] }> {
  if (doubts.length === 0) return { doubts, answered: [] };
  if (doubts.length > MOST_REMARKS) { const parts = await Promise.all([doubts.slice(0, MOST_REMARKS), doubts.slice(MOST_REMARKS)].map((some) => weighed(wish, finished, some, { files, others }, ask))); return { doubts: parts.flatMap((one) => one.doubts), answered: parts.flatMap((one) => one.answered) }; }
  const { before, given, name, now, turned } = finished;
  const called = files.map((name) => name.split('/').at(-1)!.replace(/\.[^.]*$/u, '')).filter((name) => /\p{L}{3}/u.test(name) && wish.toLowerCase().includes(name.toLowerCase()));
  const pictures: Pixels[] = [], shown: string[] = [], show = (pixels: Pixels, words: string): number => { pictures.push(pixels); shown.push(`Picture ${pictures.length.toString()}: ${words}.`); return pictures.length; };
  if (given) show(view(given, '', undefined, MOST_EDGE).pixels, 'what they gave, small, on one sheet');
  if (before) show(view(before, '', undefined, MOST_EDGE).pixels, 'the one this comes from, as it was given');
  show(view(now, '', undefined, MOST_EDGE).pixels, `the finished one, “${oneLine(name)}”, ${dimensionText(now.width, now.height)}`);
  let close = 0;
  const lines = doubts.map(({ place, why }, n) => {
    const pair = place && close < MOST_CLOSE ? pairOf(place) : null;
    if (pair) close += 1;
    return `${(n + 1).toString()}. ${why}${pair ? ` (picture ${show(pair, `the place of remark ${(n + 1).toString()}, close${place!.before ? ', before on the left, now on the right' : ''}`).toString()})` : ''}`;
  });
  const answer = await ask({ for: 'result', page: WEIGH_PAGE, pictures, words: [`The person said: ${quoted(wish)}`, `Their files: ${namesOf(files, 20)}.${called.length ? ` Where they say ${called.map((name) => `“${oneLine(name)}”`).join(', ')}, they mean the ${called.length === 1 ? 'file' : 'files'} of that name, not words to be written.` : ''}`, shown.join('\n'), ...(turned ? [turned] : []), others.length ? `The program also made: ${namesOf(others, 20)}.` : 'The program made nothing else.', `The remarks:\n${lines.join('\n')}`].join('\n\n') });
  let said: unknown = null;
  try { said = (JSON.parse(answer!.slice(answer!.indexOf('{'), answer!.lastIndexOf('}') + 1)) as { remarks?: unknown }).remarks; } catch { /* No clear answer. */ }
  if (!Array.isArray(said) || said.length !== doubts.length || !said.every((one): one is Record<string, unknown> => isRecord(one) && (typeof one.holds === 'boolean' || one.holds === 'slight'))) return { doubts, answered: [] };
  const all = said.map(({ holds, see }) => ({ holds, see: typeof see === 'string' ? see.trim().slice(0, 240) : '' })), isBack = (n: number): boolean => all[n]!.holds === false && all[n]!.see !== '';
  return {
    // Without a word of what is there instead, nothing is taken back.
    doubts: doubts.flatMap((doubt, n) => (isBack(n) ? [] : [{ ...doubt, why: all[n]!.see || doubt.why, ...(all[n]!.holds === true ? {} : { isSlight: true as const, isFaint: true as const }) }])),
    answered: doubts.flatMap(({ why }, n) => (isBack(n) ? [{ why, instead: all[n]!.see }] : [])),
  };
}
