/**
 * A wish in words, which goes to the person's Claude: `--in`, `--out`, `--say`. It says first what goes and what it costs at most, and nothing is built
 * or sent before the one yes (askMoney.ts). Every answer is kept in the output folder before it is used, so the same command goes on for nothing.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { remembered } from '@/lib/automation/askChain/memory';
import { setPrice } from '@/lib/automation/askSet/setPrice';
import { ASK_WAY_COPY, wishPrice, type AskWay } from '@/lib/automation/askWay/askWay';
import { turnsFor } from '@/lib/automation/program/programTask';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import { FRONT } from '@/lib/automation/programBox/kit/lineFront';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { namesOf } from '@/lib/automation/programBox/manyNames';
import { countNoun } from '@/lib/shell/copyFormat';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { answersIn } from '../askHarness/chainPorts';
import { troubleText } from './askAskers';
import { MOST_PHOTOS, openOut, photosIn } from './askFiles';
import type { Counts, Hands } from './askHands';
import { agreed, ceilingOf } from './askMoney';
import { HIDDEN, openRecord, printOf } from './askRecord';
import { keepRows, tellRows } from './askRows';
import { readPhotos, runWish } from './askRun';
import { Sentence, type Asked } from './askWords';

const RUN_MS = 20 * 60_000;
const TOO_MANY = 'A wish that goes to Claude takes no more until sets are joined to this command. Put up to that many into a folder; or, for a whole folder, run a kept recipe, which asks nobody: npm run ask -- run <name> --in <folder> --out <new folder>';
/** What a wish over so many photos costs, about and at the most: a few on the road of one wish, more as a set. */
export const priceOf = (photos: number): { readonly aboutUsd: number; readonly mostUsd: number } => { if (photos <= MOST_PHOTOS) return wishPrice(turnsFor(gearOf('claude-key').look), true); const { about, most } = setPrice(photos); return { aboutUsd: about / 100, mostUsd: most / 100 }; };
const goes = (photos: number, way: AskWay, price: { readonly aboutUsd: number; readonly mostUsd: number }): string => `${countNoun(photos, 'photo')}. Your words and small pictures of ${photos === 1 ? 'it' : 'them'} and of what is made go to Claude. ${way === 'key' ? ASK_WAY_COPY.usesKey(price) : `${ASK_WAY_COPY.usesPlan} It costs no money.`}`;

/** Why it ended, without a word of what went wrong inside. */
function endText(error: unknown): string {
  if (error instanceof WriterError) return error.code === 'too-long' ? 'This is too much to send at once. Use fewer photos or fewer words.' : 'No usable program came back. Say it in other words, then run it again.';
  if (error instanceof ProgramBoxError) return ['crashed', 'unavailable', 'memory', 'busy'].includes(error.code) ? 'This Mac had no room to do the work. Close other apps, then run it again.' : 'It did not work, and mending it did not help. Say it in other words, then run it again.';
  return 'It ended before a result was there. Run it again.';
}

export async function askWish(asked: Extract<Asked, { is: 'wish' }>, hands: Hands): Promise<Counts> {
  const { here, joined, signal: stop, told } = hands, way = asked.way ?? hands.savedWay(), trouble = hands.wayTrouble(way);
  if (trouble) throw new Sentence(trouble);
  if (asked.keepAs !== null) throw new Sentence('Keeping what a wish worked out as a recipe is not joined to this command yet, so nothing was sent. Run it without --keep-as.');
  const given = photosIn(resolve(here, asked.given), joined.runSet ? Infinity : MOST_PHOTOS, TOO_MANY), out = openOut(resolve(here, asked.out), given), isSet = given.names.length > MOST_PHOTOS;
  const record = await openRecord(out, given.folder, given.names, { word: 'wish', what: asked.wish, knobs: {}, front: FRONT.version }, 'model');
  try {
    const prints = new Map(given.names.map((name) => [name, printOf(join(given.folder, name))])), todo: string[] = [];
    for (const name of given.names) if (!await record.made(name, prints.get(name)!)) todo.push(name);
    if (!todo.length) told.say('This very wish was answered for these photos before, and what it made is still there: nothing is asked or made twice.');
    else {
      if (given.left.length) told.say(`Left out, because it takes photos only: ${namesOf(given.left, 5)}.`);
      const price = priceOf(todo.length), mostUsd = ceilingOf(price.mostUsd, asked);
      await agreed(goes(todo.length, way, { aboutUsd: Math.min(price.aboutUsd, mostUsd), mostUsd }), asked, hands.terminal, told);
      const desk = mkdtempSync(join(tmpdir(), 'gimpshop-ask-')), late = AbortSignal.timeout(RUN_MS), signal = AbortSignal.any([stop, late]), tools = hands.macTools(join(out, HIDDEN, 'cuts'));
      try {
        const asker = hands.askerFor(way, mostUsd, desk), ask = remembered(asker.ask, answersIn(join(out, HIDDEN, 'answers')));
        let ended: unknown = null;
        try {
          const box = await hands.openBox();
          try {
            if (isSet) await joined.runSet!({ wish: asked.wish, files: given, asker: { ...asker, ask }, mostUsd, mend: asked.mend, record, box, tools, signal, told });
            else {
              const { end: { doubts, looks, notes = [], outcome: { answer, results } }, wantedPicture } = await runWish({ ask, asks: asker.asks, box, files: { given, photos: readPhotos(given), signal }, onStage: () => undefined, tools, wish: asked.wish }), isDone = answer?.did === 'done';
              const all = isDone ? [...doubts, ...notes] : [], none = answer?.did === 'ask' ? `It asks: ${answer.say} Put your answer into --say with your wish, then run it again.` : answer?.say || 'Nothing was made of it.';
              await keepRows(record, given, todo, prints, { by: 'wish', usd: asker.usd(), lasts: () => !tools.lacksCutter(), results: isDone ? results : [], none: () => none, doubt: (_, made) => [...looks.flatMap(({ doubts: found, name }) => (!made.includes(name) ? [] : found === null ? [`Nobody could look at ${name} close up.`] : found.map(({ why }) => why))), ...all].join(' ') }, desk);
              if (isDone && answer.say) told.say(answer.say);
              if (wantedPicture) told.say('For this an image model would have to draw a picture. This command buys none, so that part is left out. The Mac app can do it.');
              if (tools.lacksCutter()) told.say('The model that cuts things out is not on this Mac, so nothing could be cut out by it.');
            }
          } finally { box.close(); }
        } catch (error) { ended = error; }
        const failed = asker.trouble();
        // What was made is told and paid for, whatever ended the run.
        for (const { files, name } of record.rows()) if (todo.includes(name)) for (const file of files) told.say(`Saved: ${join(out, file)}`);
        told.say(asker.cost());
        if (stop.aborted) throw new Sentence('Stopped. What Claude has answered is kept: the same command goes on, and nothing is asked twice.');
        if (late.aborted) throw new Sentence('It took longer than 20 minutes, so it was stopped. Ask for less at once.');
        if (failed) throw new Sentence(troubleText(failed, price));
        if (ended) throw ended instanceof Sentence ? ended : new Sentence(endText(ended));
      } finally { tools.close(); rmSync(desk, { recursive: true, force: true }); }
    }
    return tellRows(record.rows(), told, 'wish', shellQuote(asked.out), { looked: 'model' });
  } finally { await record.close(); }
}
