/**
 * Before “Done”: somebody who did not make them looks close at the finished pictures. A doubt goes back once, with the close
 * pair, for a program that starts again from the files as given; the result with fewer pictures in doubt is kept, and what
 * is still in doubt is told to the person.
 */
import { join } from 'node:path';

import { doneNote, doubtsOf, type DoneNote, type MadeFile } from '@/lib/automation/askLook/done';
import { lookAt, type Looked } from '@/lib/automation/askLook/look';
import { pairOf } from '@/lib/automation/askLook/pairs';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';

import { saveHandImage } from '../../../scripts/hand/io';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { askClaude } from './chainPorts';
import { finishedOf } from './finished';
import { filesIn } from './wishFolder';

interface Seen { readonly outcome: ProgramBoxOutcome; readonly looks: readonly Looked[]; readonly made: readonly MadeFile[]; /** Pictures with a doubt, and those nobody could look at. */ readonly inDoubt: number }
interface Asked {
  readonly wish: string; readonly given: string; readonly first: ProgramBoxOutcome; readonly opened: ReadonlySet<string>;
  /** The file that asks the small model, what it finds in its surroundings (the key), and where questions, pictures and doubts are kept. */ readonly asker: string; readonly env: NodeJS.ProcessEnv; readonly desk: string;
  /** Writes and runs one more program; null when it came to no answer. */ readonly anew: (doubt: string, picture: Picture | null) => Promise<ProgramBoxOutcome | null>;
}
/** As it stands in the reply: the pictures of the doubts are files beside it. */
type Rests = Omit<DoneNote, 'doubts'> & { readonly doubts: readonly { readonly name: string; readonly why: string; readonly picture: string | null }[] };

const sayAgain = (looks: readonly Looked[]): string => [
  'It ran to its end, but it does not reach the person yet. Somebody else looked at the result close up, before and now, and the person would send it back:',
  ...looks.flatMap(({ doubts, name }) => (doubts ?? []).map(({ place, why }) => `- ${name}${place ? `, inside left ${place.box.left.toString()}, top ${place.box.top.toString()}, right ${place.box.right.toString()}, bottom ${place.box.bottom.toString()}` : ''}: ${why}`)),
  'Find out why your program left this, and cure the cause: a limit that was too strict or too loose, a box too small, an edge that needs a soft transition. The files are as they were given; write the whole program anew and keep what was right.',
].join('\n');

export async function secondLook({ anew, asker, desk, env, first, given, opened, wish }: Asked): Promise<{ outcome: ProgramBoxOutcome; rests: Rests; look: 'fine' | 'mended' | 'doubt'; usd: number }> {
  let usd = 0;
  const ask = askClaude({ asker, env, desk, effort: 'low', spent: (line) => { usd += line.usd; } }), givenNames = filesIn(given);
  const seeAll = async (outcome: ProgramBoxOutcome): Promise<Seen> => {
    const looks: Looked[] = [], made: MadeFile[] = [];
    for await (const finished of finishedOf(given, outcome.results)) {
      made.push({ name: finished.name, from: finished.from, change: finished.change });
      looks.push(await lookAt(wish, finished, async (question) => (await ask({ ...question, model: 'small' }, new AbortController().signal)).text));
    }
    const comesFrom = sourcesOf(outcome.results.map(({ name }) => name), givenNames);
    for (const result of outcome.results) if (!made.some(({ name }) => name === result.name)) made.push({ name: result.name, from: result.kind === 'move' ? result.from : comesFrom(result.name), change: result.kind === 'move' ? 'a new name' : 'new' });
    return { outcome, looks, made, inDoubt: looks.filter(({ doubts }) => doubts === null || doubts.length > 0).length };
  };
  const picturesIn = ({ results }: ProgramBoxOutcome): number => results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop').length;
  let best = await seeAll(first), madeAnew = false;
  // Where nobody could look there is nothing to tell its writer.
  if (best.looks.some(({ doubts }) => doubts?.length)) {
    const place = best.looks.flatMap(({ doubts }) => doubts ?? []).find((one) => one.place)?.place, pair = place && pairOf(place), second = await anew(sayAgain(best.looks), pair ? { width: pair.width, height: pair.height, left: 0, top: 0, data: new Uint8ClampedArray(pair.data) } : null);
    // Refused or asked instead: what it made first is more use to the person, with the doubt beside it.
    if (second?.answer?.did === 'done' && picturesIn(second) >= picturesIn(first)) { const now = await seeAll(second); if (now.inDoubt < best.inDoubt) { best = now; madeAnew = true; } }
  }
  const pictures = best.outcome.results.flatMap((one) => (one.kind === 'picture' || one.kind === 'photoshop' ? [one.name] : [])), note = doneNote({ given: givenNames, looks: best.looks, made: best.made, madeAnew, opened, pictures });
  const doubts = await Promise.all(doubtsOf(best.looks).map(async ({ name, picture, why }, n) => {
    const file = picture ? join(desk, `doubt-${(n + 1).toString()}.jpg`) : null;
    if (picture && file) await saveHandImage(file, picture.width, picture.height, picture.data, { quality: 90 });
    return { name, why, picture: file };
  }));
  return { outcome: best.outcome, rests: { ...note, doubts }, look: best.inDoubt ? 'doubt' : madeAnew ? 'mended' : 'fine', usd };
}
