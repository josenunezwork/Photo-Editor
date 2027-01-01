/** The second look (askLook/again.ts) for the runner that measures models: who is asked, what it cost, and what is left of it on the disk. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { doneNote, doubtsOf, type DoneNote, type MadeFile } from '@/lib/automation/askLook/done';
import { lookAgain } from '@/lib/automation/askLook/again';
import type { Finished } from '@/lib/automation/askLook/look';
import { NoAnswer, type ModelAsk, type Pixels } from '@/lib/automation/askChain/types';
import { isList, namesOf, sourcesOf } from '@/lib/automation/programBox/manyNames';
import { wholeList } from '@/lib/automation/programBox/seenWords';
import { textOf } from '@/lib/automation/programBox/wordFiles';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { Who } from '@/lib/automation/program/writeProgram';

import { saveHandImage } from '../../../scripts/hand/io';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { askClaude } from './chainPorts';
import { finishedOf } from './finished';
import type { Purse } from './purse';
import { filesIn, readGiven } from './wishFolder';

interface Written { readonly program: string; readonly outcome: ProgramBoxOutcome }
interface Asked {
  readonly wish: string; readonly given: string; readonly first: Written; readonly opened: ReadonlySet<string>;
  /** The file that asks the small model, what it finds in its surroundings (the key), and where questions, pictures and doubts are kept. */ readonly asker: string; readonly env: NodeJS.ProcessEnv; readonly purse: Purse; readonly desk: string;
  /** What our own code tells of a result, and of the files as given. `kept`: of the first one, what its writer did not settle. */ readonly cameOut: (outcome: ProgramBoxOutcome) => Promise<string>; readonly about: () => Promise<string>; readonly kept: readonly string[];
  /** Writes and runs one more program; null when it came to no answer. */ readonly anew: (from: Written, doubt: string, picture: Picture | null, who: Who) => Promise<Written | null>;
}
/** As it stands in the reply: the pictures of the doubts are files beside it. */
type Rests = Omit<DoneNote, 'doubts'> & { readonly doubts: readonly { readonly name: string; readonly why: string; readonly picture: string | null }[] };

export async function secondLook({ about, anew, asker, cameOut, desk, env, first, given, kept, opened, purse, wish }: Asked): Promise<{ outcome: ProgramBoxOutcome; rests: Rests; look: 'fine' | 'mended' | 'doubt' | 'unseen'; usd: number }> {
  let usd = 0;
  const ask = askClaude({ asker, env, desk, effort: 'low', purse }), givenNames = filesIn(given), lists = givenNames.filter(isList).map((name) => `${name}:\n${wholeList(textOf(name, readFileSync(join(given, name))) ?? '')}`).join('\n\n');
  /** Null when no answer came: then nobody has looked, and that is said. */
  const asked = (model: ModelAsk['model']) => async (question: Omit<ModelAsk, 'model'>): Promise<string | null> => { try { const said = await ask({ ...question, model }, new AbortController().signal); usd += said.usd; return said.text; } catch (error) { if (error instanceof NoAnswer) return null; throw error; } };
  const photoOf = (name: string): Pixels | null => { const photo = readGiven(given, name); return photo && 'data' in photo ? { width: photo.width, height: photo.height, data: new Uint8ClampedArray(photo.data) } : null; };
  const madeIn = new Map<ProgramBoxOutcome, MadeFile[]>(), finished = async (outcome: ProgramBoxOutcome): Promise<Finished[]> => {
    const all: Finished[] = [], made: MadeFile[] = [], comesFrom = sourcesOf(outcome.results.map(({ name }) => name), givenNames);
    for await (const one of finishedOf(given, outcome.results.filter(({ kind }) => kind === 'picture'))) { made.push({ name: one.name, from: one.from, change: one.change }); all.push(one); }
    for (const result of outcome.results) if (!made.some(({ name }) => name === result.name)) made.push({ name: result.name, from: result.kind === 'move' ? result.from : comesFrom(result.name), change: result.kind === 'move' ? 'a new name' : 'new' });
    madeIn.set(outcome, made);
    return all;
  };
  const { checked, isAnew, looks, one: { outcome }, signs, told, unseen } = await lookAgain<Written>({
    wish, files: givenNames, lists, first, kept, finished, photo: (name) => Promise.resolve(photoOf(name)), ask: asked('small'), decide: asked('large'), cameOut, about,
    anew: async (from, doubt, pair, who) => { return anew(from, doubt, pair && { width: pair.width, height: pair.height, left: 0, top: 0, data: new Uint8ClampedArray(pair.data) }, who); },
  });
  const pictures = outcome.results.flatMap((one) => (one.kind === 'picture' ? [one.name] : [])), note = doneNote({ given: givenNames, looks, made: madeIn.get(outcome)!, madeAnew: isAnew, opened, pictures });
  const doubts = await Promise.all(doubtsOf(looks).map(async ({ name, picture, why }, n) => {
    const file = picture ? join(desk, `doubt-${(n + 1).toString()}.jpg`) : null;
    if (picture && file) await saveHandImage(file, picture.width, picture.height, picture.data, { quality: 90 });
    return { name, why, picture: file };
  }));
  const more = [...signs.map((why) => ({ name: '', why, picture: null })), ...[...told.doubts, ...checked].map(({ name, why }) => ({ name, why, picture: null }))];
  const words = [note.words, ...signs, ...[...told.doubts, ...checked].map(({ name, why }) => `Please look at ${name}: ${why}`), ...(told.unseen.length ? [`Not looked at a second time: ${namesOf(told.unseen, 5)}.`] : [])].filter(Boolean).join('\n');
  return { outcome, rests: { ...note, words, doubts: [...doubts, ...more] }, look: doubts.length + more.length ? 'doubt' : unseen.length ? 'unseen' : isAnew ? 'mended' : 'fine', usd };
}
