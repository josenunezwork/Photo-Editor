/**
 * What a run left undone, read from its record. `failed` names each photo that is to look at or was left, and why. `mend` sends those to the person's
 * Claude one by one, with what each was made by and why it failed: it says first what that costs at most, and nothing is sent before the one yes.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { remembered } from '@/lib/automation/askChain/memory';
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { ONCE_LIMITS } from '@/lib/automation/askSet/onceForAll';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { ASK_WAY_COPY } from '@/lib/automation/askWay/askWay';
import { SIGN_IN_COPY, unlessPlan } from '@/lib/automation/askWay/signIn';
import { parseImageDisplayDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { countNoun } from '@/lib/shell/copyFormat';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { answersIn } from '../askHarness/chainPorts';
import { troubleText } from './askAskers';
import { photosIn, type Given } from './askFiles';
import { countsOf, isDone, type Counts, type Hands, type PhotoRow } from './askHands';
import { madeByOf } from './askMadeBy';
import { agreed, ceilingOf } from './askMoney';
import { HIDDEN, openRecord, printsOf, readRun, type RunFile } from './askRecord';
import { isAside, keepRows, leftAs, ownWhy, tellRows, tellUnnamed } from './askRows';
import { readPhotos } from './askRun';
import { shelfIn, usesShelf } from './askShelf';
import { Sentence, type Asked } from './askWords';

export function tellFailed({ out: to }: Extract<Asked, { is: 'failed' }>, { here, told }: Hands): Counts {
  const { run: { asked, looked, photos, sum } } = readRun(resolve(here, to)), failed = photos.filter((one) => !isDone(one) && !isAside(one)), aside = photos.filter(isAside);
  for (const one of failed) { told.row(one); told.say(`${one.name}: ${one.state === 'check' ? `made as ${one.files.join(', ')}, to look at` : leftAs(one)}. ${ownWhy(one)}`.trim()); }
  tellUnnamed(failed, told);
  told.say(!failed.length && aside.length ? `Nothing failed. ${aside[0]!.why}` : failed.length ? `${countNoun(failed.length, asked.word === 'cards' ? 'card' : 'photo')} of ${photos.length.toString()} failed. ${looked === 'code' ? 'Nobody but code looked at the others.' : ''}`.trim() : `Nothing failed: all ${photos.length.toString()} are good${sum.accepted ? ` or accepted by a person` : ''}.${sum.missing ? ` ${asked.word === 'cards' ? countNoun(sum.missing, 'row') : countNoun(sum.missing, 'photo')} of the ${asked.word === 'cards' ? 'list' : 'folder'} ${sum.missing === 1 ? 'is' : 'are'} not made yet.` : ''}`);
  told.row({ is: 'sum', word: 'failed', ...countsOf(photos), missing: sum.missing, looked });
  return aside.length ? { ...countsOf(photos), left: countsOf(photos).left - aside.length } : countsOf(photos);
}

/** What was made of a photo before, as it lies in the folder of the run. */
function pictureIn(out: string, { files }: Pick<PhotoRow, 'files'>): Pixels | null {
  const file = files.find((name) => /\.(?:png|jpe?g|webp|tiff?)$/iu.test(name) && existsSync(join(out, name)));
  try { return file === undefined ? null : readPhotos({ folder: out, names: [file], left: [] }).get(file)!; } catch (error) { if (error instanceof Sentence) return null; throw error; }
}
/** The size that all finished pictures have; null where they differ, for then each photo has its own. */
function sizeOfAll(out: string, photos: readonly PhotoRow[]): Size | null {
  const all = photos.filter(isDone).flatMap((row) => { const [file] = row.files; try { return file === undefined ? [] : parseImageDisplayDimensionsFromPrefix(new Uint8Array(readFileSync(join(out, file)))) ?? []; } catch { return []; } }), [first] = all;
  return first && all.length > 1 && all.every(({ height, width }) => width === first.width && height === first.height) ? { width: first.width, height: first.height } : null;
}
/** What earlier lines on these photos kept, where the line took something up from there. */
const keptBy = (out: string, from: string, { asked: { front, what, word }, photos }: Pick<RunFile, 'asked' | 'photos'>): ReturnType<typeof shelfIn> | null => (word === 'line' && usesShelf(what) ? shelfIn(out, printsOf(from, photos.map(({ name }) => name)), front === 4 ? 4 : 3) : null);

export async function askMend(asked: Extract<Asked, { is: 'mend' }>, hands: Hands): Promise<Counts> {
  const { here, joined: { mendOne }, signal, told } = hands, out = resolve(here, asked.out), { from, run } = readRun(out), failed = run.photos.filter((one) => !isDone(one) && !isAside(one));
  if (run.asked.word === 'cards') throw new Sentence('A card is made by code from its list and its photo, so there is nothing to send. Mend the list, the layered file or the photo, and type the same command again.');
  // A photo that a mend did not help is not sent again by itself: only its name after --only tries once more.
  const all = asked.only === null ? failed.filter(({ by }) => by !== 'mend') : failed.filter(({ name }) => asked.only!.includes(name)), tried = failed.length - all.length;
  if (asked.only && all.length !== asked.only.length) throw new Sentence(`Not every name after --only is a photo that failed here. ${failed.length ? `Failed: ${failed.map(({ name }) => name).join(', ')}.` : 'Nothing failed here.'}`);
  if (!all.length) { told.say(tried ? `A mend was tried on all that failed here, and ${tried === 1 ? 'it is' : 'they are'} still not right. To try one once more, name it after --only.` : 'Nothing failed here, so there is nothing to mend.'); told.row({ is: 'sum', word: 'mend', ...countsOf(run.photos) }); return countsOf(run.photos); }
  if (!mendOne) throw new Sentence('Mending what failed is not joined to this command yet, so nothing was sent. Until then mend the line or the knob and run it again into the same folder.');
  // Before the sum is told, so that nobody agrees to a photo that cannot go.
  const unread = new Set<string>();
  for (const { name } of all) try { readPhotos({ folder: from, names: [name], left: [] }); } catch (error) { if (!(error instanceof Sentence)) throw error; unread.add(name); told.say(`Not sent: ${error.message}`); told.row({ is: 'unread', name, why: error.message }); }
  const wanted = all.filter(({ name }) => !unread.has(name));
  if (!wanted.length) throw new Sentence(`Nothing was sent: ${all.length === 1 ? 'the photo that failed here' : 'not one of the photos that failed here'} ${all.length === 1 ? 'cannot' : 'can'} be read.`);
  const way = asked.way ?? hands.savedWay(), trouble = hands.wayTrouble(way), each = ONCE_LIMITS.inGroup.usd, mostUsd = ceilingOf(wanted.length * each, asked);
  if (trouble) throw new Sentence(trouble);
  const paidBy = way === 'plan' ? await hands.paidBy() : null;
  await agreed(`${countNoun(wanted.length, 'photo')} ${wanted.length === 1 ? 'goes' : 'go'} to Claude one by one, each as a small picture and places in it at full size, with its file’s name, what it was made by and why it failed. ${way === 'key' ? `Never more than ${moneyText(mostUsd)} on your API key.` : paidBy !== 'plan' ? SIGN_IN_COPY.pays[unlessPlan(paidBy)] : `${ASK_WAY_COPY.usesPlan} ${SIGN_IN_COPY.pastPlan}`}${way === 'key' ? '' : ` ${addedBy('claude')!}`}`, asked, hands.terminal, told, way === 'key' || paidBy === 'plan');
  const given = photosIn(from, Infinity), record = await openRecord(out, from, given.names, run.asked, run.looked);
  try {
    const desk = mkdtempSync(join(tmpdir(), 'ask-mend-')), tools = hands.macTools(join(out, HIDDEN, 'cuts'));
    try {
      const asker = hands.askerFor(way, mostUsd, desk, paidBy), ask = remembered(asker.ask, answersIn(join(out, HIDDEN, 'answers'))), box = await hands.openBox(), size = sizeOfAll(out, run.photos), kept = keptBy(out, from, run);
      let sent = 0;
      try {
        for (const row of wanted) {
          if (signal.aborted || asker.trouble() || asker.usd() >= mostUsd) break;
          const one: Given = { folder: from, names: [row.name], left: [] }, before = asker.usd(), { note, program } = madeByOf(out, run.asked, row.print);
          const mended = await mendOne({ row, asked: { ...run.asked, program }, note, before: pictureIn(out, row), of: run.photos.length, size, kept, asker: { ...asker, ask }, mostUsd: Math.min(each, mostUsd - before), box, files: { given: one, photos: readPhotos(one), signal }, tools }).catch((error: unknown) => { if (signal.aborted) return null; throw error; });
          if (!mended || signal.aborted) break;
          const { results, state, why } = mended;
          sent += 1;
          const usd = asker.usd() - before + row.cents / 100;
          // Nobody could be asked any more: that says nothing of the photo, so the same command sends it again.
          if (state === 'left' && asker.trouble()) { await record.add({ ...row, cents: Math.ceil(usd * 100 - 1e-6) }); sent -= 1; break; }
          // What was made before stays the photo's picture when the mend made none.
          if (state === 'left') await record.add({ ...row, by: 'mend', cents: Math.ceil(usd * 100 - 1e-6), why: `${row.why} A mend did not help: ${why || 'nothing better came of it.'}`.trim() });
          else await keepRows(record, one, [row.name], new Map([[row.name, row.print]]), { by: 'mend', usd, results, doubt: () => (state === 'check' ? why || 'Something stands out in it.' : ''), none: () => why || row.why }, desk);
        }
      } finally { box.close(); }
      told.say(asker.cost());
      if (sent < wanted.length && !signal.aborted && !asker.trouble()) told.say(`${countNoun(wanted.length - sent, 'photo')} ${wanted.length - sent === 1 ? 'was' : 'were'} not sent: the most that this may cost was reached. The same command goes on with ${wanted.length - sent === 1 ? 'it' : 'them'}.`);
      if (signal.aborted) throw new Sentence('Stopped. What is mended stays: the same command goes on with the others.');
      const failedNow = asker.trouble();
      if (failedNow) throw new Sentence(troubleText(failedNow, { aboutUsd: mostUsd, mostUsd }));
    } finally { tools.close(); rmSync(desk, { recursive: true, force: true }); }
    return tellRows(record.rows(), told, 'mend', shellQuote(asked.out), { looked: 'model' });
  } finally { await record.close(); }
}
