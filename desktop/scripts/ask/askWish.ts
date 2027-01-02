/**
 * A wish in words, which goes to the person's Claude: `--in`, `--out`, `--say`. It says first what goes and what it costs at most, and nothing is built
 * or sent before the one yes (askMoney.ts). Every answer is kept in the output folder before it is used, so the same command goes on for nothing.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { setAnewSaid } from '@/lib/automation/askRoad/leftOpen';
import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { remembered } from '@/lib/automation/askChain/memory';
import { isHardWish, openStrongest } from '@/lib/automation/askDesk/whoLeads';
import { setPrice } from '@/lib/automation/askSet/setPrice';
import { ASK_WAY_COPY, wishPrice, type AskWay } from '@/lib/automation/askWay/askWay';
import { SIGN_IN_COPY, unlessPlan, type SignIn } from '@/lib/automation/askWay/signIn';
import { turnsFor } from '@/lib/automation/program/programTask';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { namesOf, sourcesOf } from '@/lib/automation/programBox/manyNames';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { answersIn } from '../askHarness/chainPorts';
import { troubleText } from './askAskers';
import { MOST_PHOTOS, openOut, photosIn, tellPassed } from './askFiles';
import type { Counts, Hands, KeptIn } from './askHands';
import { declares, provedAs } from './askKeepAs';
import { noteMadeBy } from './askMadeBy';
import { agreed, ceilingOf } from './askMoney';
import { isOfSet, tableFor } from './askPlan';
import { HIDDEN, openRecord, printsOf } from './askRecord';
import { keepRows, tellRows } from './askRows';
import { readPhotos, runWish } from './askRun';
import { isForSet, runSet } from './askRunSet';
import { sourcesIn, whoseIs } from './askWhose';
import { Sentence, type Asked } from './askWords';

/** One wish is answered by then, or never; a set goes on for as long as it makes its photos. */
const RUN_MS = 20 * 60_000, SET_MS = 12 * 60 * 60_000;
/** As many as a set of the app takes. */
const MOST_IN_SET = 300, TOO_MANY = 'Put up to that many into a folder, then do the others after them; or run a kept recipe, which takes any number and asks nobody: npm run ask -- run <name> --in <folder> --out <new folder>';
/** What a wish over so many photos costs, about and at the most: a few on the road of one wish, more as a set. */
export const priceOf = (photos: number): { readonly aboutUsd: number; readonly mostUsd: number } => { if (photos <= MOST_PHOTOS) return wishPrice(turnsFor(gearOf('claude-key').look), true); const { about, most } = setPrice(photos); return { aboutUsd: about / 100, mostUsd: most / 100 }; };
const goes = (photos: number, way: AskWay, price: { readonly aboutUsd: number; readonly mostUsd: number }, isLed: boolean, paidBy: SignIn | null): string => `${countNoun(photos, 'photo')}. Your words, the ${photos === 1 ? 'file’s name' : 'files’ names'} and small pictures of ${photos === 1 ? 'it' : 'them'} and of what is made, and places in them at full size, go to Claude. ${way === 'key' ? ASK_WAY_COPY.usesKey(price) : paidBy !== 'plan' ? SIGN_IN_COPY.pays[unlessPlan(paidBy)] : `${isLed ? `Uses your Claude plan, and more of it than usual: this is hard, or may be, so ${gearOf('claude').next!.name!} writes it.` : ASK_WAY_COPY.usesPlan} ${SIGN_IN_COPY.pastPlan}`}${way === 'key' ? '' : ` ${addedBy('claude')!}`}`;

/** Why it ended, without a word of what went wrong inside. */
function endText(error: unknown): string {
  if (error instanceof WriterError) return error.code === 'too-long' ? 'This is too much to send at once. Use fewer photos or fewer words.' : 'No usable program came back. Say it in other words, then run it again.';
  if (error instanceof ProgramBoxError) return ['crashed', 'unavailable', 'memory', 'busy'].includes(error.code) ? 'This Mac had no room to do the work. Close other apps, then run it again.' : 'It did not work, and mending it did not help. Say it in other words, then run it again.';
  return 'It ended before a result was there. Run it again.';
}

export async function askWish(asked: Extract<Asked, { is: 'wish' }>, hands: Hands): Promise<Counts> {
  const { here, joined, signal: stop, told } = hands, way = asked.way ?? hands.savedWay(), trouble = hands.wayTrouble(way);
  if (trouble) throw new Sentence(trouble);
  if (asked.keepAs !== null && !joined.keepAs) throw new Sentence('Keeping what a wish worked out as a recipe is not joined to this command yet, so nothing was sent. Run it without --keep-as.');
  const keep = asked.keepAs === null ? null : await joined.keepAs!({ as: asked.keepAs, given: asked.given, out: asked.out, project: asked.project }, hands);
  const given = photosIn(resolve(here, asked.given), MOST_IN_SET, TOO_MANY), out = openOut(resolve(here, asked.out), given);
  tellPassed(given, told);
  const record = await openRecord(out, given.folder, given.names, { word: 'wish', what: asked.wish, knobs: {}, front: asked.front }, 'model');
  try {
    const prints = printsOf(given.folder, given.names), todo: string[] = [];
    for (const name of given.names) if (!await record.made(name, prints.get(name)!)) todo.push(name);
    if (!todo.length) told.say('This very wish was answered for these photos before, and what it made is still there: nothing is asked or made twice.');
    else {
      if (given.left.length) told.say(`Left out, because it takes photos only: ${namesOf(given.left, 5)}.`);
      const isSet = isForSet(out, asked, todo, prints), paidBy = way === 'plan' ? await hands.paidBy() : null, isLed = paidBy === 'plan' && !isSet && isHardWish(asked.wish);
      if (isSet && asked.mend && !joined.mendOne) throw new Sentence('Mending by itself is not joined to this command yet, so nothing was sent. Run it without --mend: what is not right is named, with why.');
      const price = priceOf(todo.length), mostUsd = ceilingOf(price.mostUsd, asked);
      await agreed(goes(todo.length, way, { aboutUsd: Math.min(price.aboutUsd, mostUsd), mostUsd }, isLed, paidBy), asked, hands.terminal, told, way === 'key' || paidBy === 'plan');
      const desk = mkdtempSync(join(tmpdir(), 'gimpshop-ask-')), late = AbortSignal.timeout(isSet ? SET_MS : RUN_MS), signal = AbortSignal.any([stop, late]), tools = hands.macTools(join(out, HIDDEN, 'cuts'));
      try {
        const asker = hands.askerFor(way, mostUsd, desk, paidBy), ask = remembered(asker.ask, answersIn(join(out, HIDDEN, 'answers')));
        let ended: unknown = null;
        try {
          const box = await hands.openBox();
          try {
            if (isSet) await runSet({ wish: asked.wish, front: asked.front, given, todo, prints, asker: { ...asker, ask }, mostUsd, mendOne: asked.mend ? joined.mendOne : null, keep, record, box, tools, signal, told, today: hands.today() });
            else {
              // Of a larger folder only what is not made yet: the others have their rows.
              const some = given.names.length > MOST_PHOTOS ? { ...given, names: todo } : given;
              let table: ReturnType<typeof tableFor> | null = null;
              const beside = async (program: string): Promise<KeptIn | null> => (some.names.length > 1 && isOfSet(program, asked.front) ? table ??= tableFor({ given: some, prints, out, box, tools, signal, start: { front: asked.front } }) : null);
              const files = { given: some, photos: readPhotos(some), signal }, { end: { declared, doubts, looks, notes = [], outcome: { answer, printed, results }, program }, isCutOff, wantedPicture } = await runWish({ ask, asks: asker.asks, beside, box, front: asked.front, files, onStage: () => undefined, isAlone: !given.isWhole && given.names.length === 1 && asked.keepAs === null, ...(asked.keepAs !== null && asked.front === 4 ? { recipes: declares(asked.keepAs) } : {}), ...(isLed ? { strongest: openStrongest((words) => { told.say(words); }) } : {}), tools, wish: asked.wish }), isDone = answer?.did === 'done';
              // Of several photos the kit's own signs count, also those that the writer was asked about and stands by.
              const signs = isDone && some.names.length > 1 ? signsOf(printed) : [], own = new Set(signs.map(signForPerson)), all = isDone ? [...signs, ...doubts.filter((one) => !own.has(one)), ...notes] : [], none = answer?.did === 'ask' ? `It asks: ${answer.say} Put your answer into --say with your wish, then run it again.` : answer?.say || 'Nothing was made of it.';
              const from = sourcesOf(results, some.names, { anyKind: true }), whose = whoseIs(all, sourcesIn(program, results, from, some.names, (name) => results.some((one) => from(one.name) === name)), some.names.length, (one) => (signs.includes(one) ? signForPerson(one) : one));
              noteMadeBy(record, todo.map((name) => prints.get(name)!), { program, note: '' });
              await keepRows(record, some, todo, prints, { by: 'wish', usd: asker.usd(), isCutOff, lasts: () => !tools.lacksCutter(), results: isDone ? results : [], none: () => none, doubt: (photo, made) => [...looks.flatMap(({ doubts: found, name }) => (!made.includes(name) ? [] : found === null ? [`Nobody could look at ${name} close up.`] : found.map(({ why }) => why))), ...whose.of(photo)].join(' '), unnamed: whose.unnamed }, desk);
              if (isDone && answer.say) told.say(answer.say);
              const anew = isDone ? setAnewSaid(results) : null;
              if (anew) told.say(anew);
              if (keep && isDone) {
                const [own] = declared?.recipes.values() ?? [], right = new Set(record.rows().flatMap(({ name, state }) => (state === 'good' ? [name] : [])));
                const worked = await provedAs({ line: program, declared: isRecord(own) && typeof own.program === 'string' ? { program: own.program, knobs: own.knobs } : null, front: asked.front, wish: asked.wish, today: hands.today(), given: { ...some, names: todo }, photos: files.photos, box, tools, signal, right });
                if ('why' in worked) told.say(`What was worked out holds for these photos alone, so it is not proposed as a recipe. ${worked.why}`); else await keep([worked]);
              }
              if (wantedPicture) told.say('For this an image model would have to draw a picture. This command buys none, so that part is left out. The Mac app can do it.');
              if (tools.lacksCutter()) told.say('The model that cuts things out is not on this Mac, so nothing could be cut out by it.');
            }
          } finally { box.close(); }
        } catch (error) { ended = error; }
        const failed = asker.trouble();
        // What was made is told and paid for, whatever ended the run.
        for (const { files, name, why } of record.rows()) if (todo.includes(name)) { for (const file of files) told.say(`Saved: ${join(out, file)}`); if (signal.aborted && files.length && why) told.say(`Look at ${files.join(', ')}: ${why}`); }
        told.say(asker.cost());
        if (stop.aborted) throw new Sentence(`Stopped. ${isSet ? `${record.rows().filter(({ files }) => files.length).length.toString()} of ${given.names.length.toString()} are made. ` : ''}What Claude has answered is kept: the same command goes on, and asks only what has no answer yet.`);
        if (late.aborted) throw new Sentence(isSet ? 'It took longer than 12 hours, so it was stopped. The same command goes on, and nothing is asked twice.' : 'It took longer than 20 minutes, so it was stopped. Ask for less at once.');
        if (failed) throw new Sentence(troubleText(failed, price));
        if (ended) throw ended instanceof Sentence ? ended : new Sentence(endText(ended), { cause: ended });
      } finally { tools.close(); rmSync(desk, { recursive: true, force: true }); }
    }
    return tellRows(record.rows(), told, 'wish', shellQuote(asked.out), { looked: 'model' });
  } finally { await record.close(); }
}
