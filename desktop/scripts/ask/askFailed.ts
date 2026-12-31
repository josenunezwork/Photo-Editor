/**
 * What a run left undone, read from its record. `failed` names each photo that is to look at or was left, and why. `mend` sends those to the person's
 * Claude one by one, with what each was made by and why it failed: it says first what that costs at most, and nothing is sent before the one yes.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { ONCE_LIMITS } from '@/lib/automation/askSet/onceForAll';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { ASK_WAY_COPY } from '@/lib/automation/askWay/askWay';
import { countNoun } from '@/lib/shell/copyFormat';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { troubleText } from './askAskers';
import { photosIn, type Given } from './askFiles';
import { countsOf, isDone, type Counts, type Hands } from './askHands';
import { agreed, ceilingOf } from './askMoney';
import { HIDDEN, openRecord, readRun } from './askRecord';
import { isAside, keepRows, leftAs, tellRows } from './askRows';
import { readPhotos } from './askRun';
import { Sentence, type Asked } from './askWords';

export function tellFailed({ out: to }: Extract<Asked, { is: 'failed' }>, { here, told }: Hands): Counts {
  const { run: { asked, looked, photos, sum } } = readRun(resolve(here, to)), failed = photos.filter((one) => !isDone(one) && !isAside(one)), aside = photos.filter(isAside);
  for (const one of failed) { told.row(one); told.say(`${one.name}: ${one.state === 'check' ? `made as ${one.files.join(', ')}, to look at` : leftAs(one)}. ${one.why}`); }
  told.say(!failed.length && aside.length ? `Nothing failed. ${aside[0]!.why}` : failed.length ? `${countNoun(failed.length, asked.word === 'cards' ? 'card' : 'photo')} of ${photos.length.toString()} failed. ${looked === 'code' ? 'Nobody but code looked at the others.' : ''}`.trim() : `Nothing failed: all ${photos.length.toString()} are good${sum.accepted ? ` or accepted by a person` : ''}.${sum.missing ? ` ${asked.word === 'cards' ? countNoun(sum.missing, 'row') : countNoun(sum.missing, 'photo')} of the ${asked.word === 'cards' ? 'list' : 'folder'} ${sum.missing === 1 ? 'is' : 'are'} not made yet.` : ''}`);
  told.row({ is: 'sum', word: 'failed', ...countsOf(photos), missing: sum.missing, looked });
  return aside.length ? { ...countsOf(photos), left: countsOf(photos).left - aside.length } : countsOf(photos);
}

export async function askMend(asked: Extract<Asked, { is: 'mend' }>, hands: Hands): Promise<Counts> {
  const { here, joined: { mendOne }, signal, told } = hands, out = resolve(here, asked.out), { from, run } = readRun(out), failed = run.photos.filter((one) => !isDone(one) && !isAside(one));
  if (run.asked.word === 'cards') throw new Sentence('A card is made by code from its list and its photo, so there is nothing to send. Mend the list, the layered file or the photo, and type the same command again.');
  // A photo that a mend did not help is not sent again by itself: only its name after --only tries once more.
  const wanted = asked.only === null ? failed.filter(({ by }) => by !== 'mend') : failed.filter(({ name }) => asked.only!.includes(name)), tried = failed.length - wanted.length;
  if (asked.only && wanted.length !== asked.only.length) throw new Sentence(`Not every name after --only is a photo that failed here. ${failed.length ? `Failed: ${failed.map(({ name }) => name).join(', ')}.` : 'Nothing failed here.'}`);
  if (!wanted.length) { told.say(tried ? `A mend was tried on all that failed here, and ${tried === 1 ? 'it is' : 'they are'} still not right. To try one once more, name it after --only.` : 'Nothing failed here, so there is nothing to mend.'); told.row({ is: 'sum', word: 'mend', ...countsOf(run.photos) }); return countsOf(run.photos); }
  if (!mendOne) throw new Sentence('Mending what failed is not joined to this command yet, so nothing was sent. Until then mend the line or the knob and run it again into the same folder.');
  const way = asked.way ?? hands.savedWay(), trouble = hands.wayTrouble(way), each = ONCE_LIMITS.inGroup.usd, mostUsd = ceilingOf(wanted.length * each, asked);
  if (trouble) throw new Sentence(trouble);
  await agreed(`${countNoun(wanted.length, 'photo')} ${wanted.length === 1 ? 'goes' : 'go'} to Claude one by one, each as a small picture with what it was made by and why it failed. ${way === 'key' ? `Never more than ${moneyText(mostUsd)} on your API key.` : `${ASK_WAY_COPY.usesPlan} It costs no money.`}`, asked, hands.terminal, told);
  const given = photosIn(from, Infinity), record = await openRecord(out, from, given.names, run.asked, run.looked);
  try {
    const desk = mkdtempSync(join(tmpdir(), 'ask-mend-')), tools = hands.macTools(join(out, HIDDEN, 'cuts'));
    try {
      const asker = hands.askerFor(way, mostUsd, desk), box = await hands.openBox();
      try {
        for (const row of wanted) {
          if (signal.aborted || asker.trouble()) break;
          const one: Given = { folder: from, names: [row.name], left: [] }, before = asker.usd();
          const { results, state, why } = await mendOne({ row, asked: run.asked, asker, mostUsd: Math.min(each, mostUsd - before), box, files: { given: one, photos: readPhotos(one), signal }, tools });
          if (signal.aborted) break;
          const usd = asker.usd() - before + row.cents / 100;
          // What was made before stays the photo's picture when the mend made none.
          if (state === 'left') await record.add({ ...row, by: 'mend', cents: Math.ceil(usd * 100 - 1e-6), why: `${row.why} A mend did not help: ${why || 'nothing better came of it.'}`.trim() });
          else await keepRows(record, one, [row.name], new Map([[row.name, row.print]]), { by: 'mend', usd, results, doubt: () => (state === 'check' ? why || 'Something stands out in it.' : ''), none: () => why || row.why }, desk);
        }
      } finally { box.close(); }
      told.say(asker.cost());
      if (signal.aborted) throw new Sentence('Stopped. What is mended stays: the same command goes on with the others.');
      const failedNow = asker.trouble();
      if (failedNow) throw new Sentence(troubleText(failedNow, { aboutUsd: mostUsd, mostUsd }));
    } finally { tools.close(); rmSync(desk, { recursive: true, force: true }); }
    return tellRows(record.rows(), told, 'mend', shellQuote(asked.out), { looked: 'model' });
  } finally { await record.close(); }
}
