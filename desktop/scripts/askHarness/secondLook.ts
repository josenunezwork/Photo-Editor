/**
 * Before “Done”: somebody who did not make them looks close at the finished pictures, or, where none was made, again at the photos
 * an answer speaks of; each doubt is weighed once more. Photoshop files are left to the signs our own code finds (kit/signs.ts):
 * their pictures may still show old words. A doubt goes back once, with the close pair, for a program that starts again from the
 * files as given; the result with less in doubt is kept, and what is still in doubt is told to the person.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { doneNote, doubtsOf, type DoneNote, type MadeFile } from '@/lib/automation/askLook/done';
import { lookAt, type Looked } from '@/lib/automation/askLook/look';
import { pairOf } from '@/lib/automation/askLook/pairs';
import { lookAtTold, MOST_TOLD, toldOf, type ToldDoubt } from '@/lib/automation/askLook/told';
import { weighed } from '@/lib/automation/askLook/weighed';
import { NoAnswer, type ModelAsk, type Pixels } from '@/lib/automation/askChain/types';
import { isList } from '@/lib/automation/programBox/manyNames';
import { beginningOf, signForPerson } from '@/lib/automation/programBox/seenWords';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';

import { saveHandImage } from '../../../scripts/hand/io';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { askClaude } from './chainPorts';
import { finishedOf } from './finished';
import type { Purse } from './purse';
import { filesIn, readGiven } from './wishFolder';

interface Seen { readonly outcome: ProgramBoxOutcome; readonly looks: readonly Looked[]; readonly made: readonly MadeFile[]; /** Of photos an answer speaks of; null when nobody could tell. */ readonly told: readonly ToldDoubt[] | null; /** Photos beyond the first ones, which nobody looked at again. */ readonly beyond: number; /** What our own code still finds odd. */ readonly signs: readonly string[]; /** What has a doubt, and what nobody could look at. */ readonly inDoubt: number }
interface Asked {
  readonly wish: string; readonly given: string; readonly first: ProgramBoxOutcome; readonly opened: ReadonlySet<string>;
  /** The file that asks the small model, what it finds in its surroundings (the key), and where questions, pictures and doubts are kept. */ readonly asker: string; readonly env: NodeJS.ProcessEnv; readonly purse: Purse; readonly desk: string;
  /** What our own code finds odd about a result. `kept`: of the first one, what its writer did not settle. */ readonly signsIn: (outcome: ProgramBoxOutcome) => Promise<readonly string[]>; readonly kept: readonly string[];
  /** Writes and runs one more program; null when it came to no answer. */ readonly anew: (doubt: string, picture: Picture | null) => Promise<ProgramBoxOutcome | null>;
}
/** As it stands in the reply: the pictures of the doubts are files beside it. */
type Rests = Omit<DoneNote, 'doubts'> & { readonly doubts: readonly { readonly name: string; readonly why: string; readonly picture: string | null }[] };

const sayAgain = ({ looks, signs, told }: Seen): string => [
  'It ran to its end, but it does not reach the person yet. Somebody else looked at the result close up, before and now, and the person would send it back:',
  ...signs.map((sign) => `- ${sign}`), ...(told ?? []).map(({ name, why }) => `- what you say of ${name}: ${why}`),
  ...looks.flatMap(({ doubts, name }) => (doubts ?? []).map(({ place, why }) => `- ${name}${place ? `, inside left ${place.box.left.toString()}, top ${place.box.top.toString()}, right ${place.box.right.toString()}, bottom ${place.box.bottom.toString()}` : ''}: ${why}`)),
  'Find out why your program left this, and cure the cause: a limit that was too strict or too loose, a box too small, an edge that needs a soft transition, a photo taken for something else. The files are as they were given; write the whole program anew and keep what was right.',
].join('\n');

export async function secondLook({ anew, asker, desk, env, first, given, kept, opened, purse, signsIn, wish }: Asked): Promise<{ outcome: ProgramBoxOutcome; rests: Rests; look: 'fine' | 'mended' | 'doubt' | 'unseen'; usd: number }> {
  let usd = 0;
  const ask = askClaude({ asker, env, desk, effort: 'low', purse }), givenNames = filesIn(given), lists = givenNames.filter(isList).map((name) => `${name}:\n${beginningOf(readFileSync(join(given, name), 'utf8'))}`).join('\n\n');
  /** Null when no answer came: then nobody has looked, and that is said. */
  const asked = async (question: Omit<ModelAsk, 'model'>): Promise<string | null> => { try { const said = await ask({ ...question, model: 'small' }, new AbortController().signal); usd += said.usd; return said.text; } catch (error) { if (error instanceof NoAnswer) return null; throw error; } };
  const photoOf = (name: string): Pixels | null => { const photo = readGiven(given, name); return photo && 'data' in photo ? { width: photo.width, height: photo.height, data: new Uint8ClampedArray(photo.data) } : null; };
  const seeAll = async (outcome: ProgramBoxOutcome, signs: readonly string[]): Promise<Seen> => {
    const looks: Looked[] = [], made: MadeFile[] = [], names = outcome.results.map(({ name }) => name);
    for await (const finished of finishedOf(given, outcome.results.filter(({ kind }) => kind === 'picture'))) {
      made.push({ name: finished.name, from: finished.from, change: finished.change });
      const seen = await lookAt(wish, finished, asked);
      looks.push({ ...seen, doubts: seen.doubts && await weighed(wish, finished, seen.doubts, { files: givenNames, others: names.filter((name) => name !== finished.name) }, asked) });
    }
    const comesFrom = sourcesOf(names, givenNames), photos = toldOf(givenNames, outcome.answer!, outcome.results, lists);
    for (const result of outcome.results) if (!made.some(({ name }) => name === result.name)) made.push({ name: result.name, from: result.kind === 'move' ? result.from : comesFrom(result.name), change: result.kind === 'move' ? 'a new name' : 'new' });
    const told = photos.length ? await lookAtTold({ wish, answer: outcome.answer!, photos, lists, read: photoOf, ask: asked }) : [];
    return { outcome, looks, made, told, beyond: Math.max(0, photos.length - MOST_TOLD), signs, inDoubt: looks.filter(({ doubts }) => doubts === null || doubts.length > 0).length + signs.length + (told?.length ?? 1) };
  };
  const picturesIn = ({ results }: ProgramBoxOutcome): number => results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop').length;
  let best = await seeAll(first, kept), madeAnew = false;
  // Where nobody could look there is nothing to tell its writer.
  if (best.looks.some(({ doubts }) => doubts?.length) || best.told?.length || best.signs.length) {
    const place = best.looks.flatMap(({ doubts }) => doubts ?? []).find((one) => one.place)?.place, pair = place && pairOf(place), second = await anew(sayAgain(best), pair ? { width: pair.width, height: pair.height, left: 0, top: 0, data: new Uint8ClampedArray(pair.data) } : null);
    // Refused or asked instead: what it made first is more use to the person, with the doubt beside it.
    if (second?.answer?.did === 'done' && picturesIn(second) >= picturesIn(first)) { const now = await seeAll(second, (await signsIn(second)).map(signForPerson)); if (now.inDoubt < best.inDoubt) { best = now; madeAnew = true; } }
  }
  const pictures = best.outcome.results.flatMap((one) => (one.kind === 'picture' ? [one.name] : [])), note = doneNote({ given: givenNames, looks: best.looks, made: best.made, madeAnew, opened, pictures });
  const doubts = await Promise.all(doubtsOf(best.looks).map(async ({ name, picture, why }, n) => {
    const file = picture ? join(desk, `doubt-${(n + 1).toString()}.jpg`) : null;
    if (picture && file) await saveHandImage(file, picture.width, picture.height, picture.data, { quality: 90 });
    return { name, why, picture: file };
  }));
  const more = [...best.signs.map((why) => ({ name: '', why, picture: null })), ...(best.told ?? []).map(({ name, why }) => ({ name, why, picture: null }))];
  const words = [note.words, ...best.signs, ...(best.told ?? []).map(({ name, why }) => `Please look at ${name}: ${why}`), ...(best.told ? [] : ['Nobody has looked at the photos a second time.']), ...(best.beyond ? [`Only the first ${MOST_TOLD.toString()} photos were looked at a second time.`] : [])].filter(Boolean).join('\n');
  return { outcome: best.outcome, rests: { ...note, words, doubts: [...doubts, ...more] }, look: doubts.length + more.length ? 'doubt' : best.inDoubt ? 'unseen' : madeAnew ? 'mended' : 'fine', usd };
}
