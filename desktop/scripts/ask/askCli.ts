/**
 * Ask from the command line, for a person:
 *
 *   npm run ask -- --in <photo or folder> --out <folder> --say "make the background white" [--with plan|key]
 *   npm run ask:way [-- plan|key]
 *
 * The way to Claude is the one the app has saved; `--with` counts for one run. A key comes from ANTHROPIC_API_KEY alone.
 */
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import { ASK_WAY_COPY, wayOf, wishPrice, type AskWay } from '@/lib/automation/askWay/askWay';
import { turnsFor } from '@/lib/automation/program/programTask';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { leftAlone, namesOf } from '@/lib/automation/programBox/manyNames';

import { appFolder, readAskWay, writeAskWay } from '../../../scripts/claudeKey/askWayChoice';
import { keyDeps } from '../../../scripts/claudeKey/claudeByKey';
import { keyAsker, planAsker, troubleText } from './askAskers';
import { openOut, photosIn, saveResults } from './askFiles';
import { KEY_PLACE, takeKey, withoutKeys } from './askKey';
import { readPhotos, runWish, type Ran } from './askRun';
import { askedIn, Sentence, type Asked } from './askWords';

const RUN_MS = 20 * 60_000;
const key = takeKey(), price = wishPrice(turnsFor(gearOf('claude-key').look), true);
const say = (line: string): void => { console.log(withoutKeys(line)); };
const hasCommand = (): boolean => (process.env.PATH ?? '').split(delimiter).some((folder) => { try { accessSync(join(folder, 'claude'), constants.X_OK); return folder !== ''; } catch { return false; } });
const nameOf: Readonly<Record<AskWay, string>> = { plan: 'your Claude plan', key: 'your API key' };

function tellWay(save: AskWay | null): void {
  if (save) try { writeAskWay(appFolder(), save); } catch { throw new Sentence(`The choice could not be saved in ${appFolder()}. Look whether that folder can be written to.`); }
  const chosen = readAskWay(appFolder());
  say(`Ask runs through ${nameOf[wayOf(chosen)]}, here and in the Mac app${chosen ? '' : '. Nobody has chosen yet'}.`);
  say(hasCommand() ? 'Claude plan: the claude command is here. A run says so if it is not signed in.' : 'Claude plan: the claude command is not here. Install Claude Code and sign in.');
  say(key ? `API key: there is one in ${KEY_PLACE}. ${ASK_WAY_COPY.usesKey(price)}` : `API key: there is no usable one in ${KEY_PLACE}. The one the Mac app keeps cannot be read here, because only the app can unlock it.`);
}

/** What was made, in words; whether the person has what they asked for. */
async function tellEnd({ end: { doubts, looks, notes = [], outcome }, lacksCutter, wantedPicture }: Ran, names: readonly string[], folder: string, out: string, desk: string): Promise<boolean> {
  const { answer, results } = outcome, isDone = answer?.did === 'done', saved = isDone ? await saveResults(results, folder, out, join(desk, 'results')) : [];
  for (const path of saved) say(`Saved: ${path}`);
  if (answer?.say) say(answer.say);
  if (answer?.did === 'ask') say('Put your answer into --say with your wish, then run it again.');
  if (isDone && !saved.length) say('It made no file.');
  const alone = isDone ? leftAlone(names, results, answer.say) : null;
  if (alone) say(alone);
  for (const { doubts: found, name } of saved.length ? looks : []) {
    if (!found) say(`Nobody could look at ${name} close up. Look at it yourself.`);
    for (const { why } of found ?? []) say(`Look at ${name} yourself: ${why}`);
  }
  if (saved.length) for (const line of [...doubts, ...notes]) say(line);
  if (wantedPicture) say('For this an image model would have to draw a picture. This command buys none, so that part is left out. The Mac app can do it.');
  if (lacksCutter) say('The model that cuts things out is not on this Mac, so nothing could be cut out by it.');
  return saved.length > 0;
}

/** Why it ended, without a word of what went wrong inside. */
function endText(error: unknown): string {
  if (error instanceof WriterError) return error.code === 'too-long' ? 'This is too much to send at once. Use fewer photos or fewer words.' : 'No usable program came back. Say it in other words, then run it again.';
  if (error instanceof ProgramBoxError) return ['crashed', 'unavailable', 'memory', 'busy'].includes(error.code) ? 'This Mac had no room to do the work. Close other apps, then run it again.' : 'It did not work, and mending it did not help. Say it in other words, then run it again.';
  return 'It ended before a result was there. Run it again.';
}

/** npm starts this in the folder of the project; the person meant the one they are in. */
const HERE = process.env.INIT_CWD ?? process.cwd();
async function runAsk({ given: path, out: to, way: once, wish }: Extract<Asked, { is: 'run' }>): Promise<boolean> {
  const way = once ?? wayOf(readAskWay(appFolder()));
  if (way === 'key' && !key) throw new Sentence(troubleText('no-key', price));
  if (way === 'plan' && !hasCommand()) throw new Sentence(troubleText('no-command', price));
  const given = photosIn(resolve(HERE, path)), out = openOut(resolve(HERE, to), given.folder), photos = readPhotos(given), desk = mkdtempSync(join(tmpdir(), 'gimpshop-ask-')), halt = new AbortController(), late = AbortSignal.timeout(RUN_MS), signal = AbortSignal.any([halt.signal, late]);
  try {
    const asker = way === 'key' ? keyAsker(key!, price.mostUsd, keyDeps(process.env), desk) : planAsker(desk);
    say(way === 'key' ? ASK_WAY_COPY.usesKey(price) : `${ASK_WAY_COPY.usesPlan} It costs no money.`);
    if (way === 'plan' && key && !once) say(`There is an API key, too. It is not used unless you add --with key. ${ASK_WAY_COPY.usesKey(price)}`);
    if (given.left.length) say(`Left out, because it takes photos only: ${namesOf(given.left, 5)}.`);
    process.once('SIGINT', () => { halt.abort(new Error('Stopped.')); });
    let isDone = false, ended: unknown = null;
    try { isDone = await tellEnd(await runWish({ asker, given, photos, signal, wish, onStage: () => undefined }), given.names, given.folder, out, desk); } catch (error) { ended = error; }
    const trouble = asker.trouble();
    say(asker.cost());
    if (halt.signal.aborted) throw new Sentence('Stopped.');
    if (late.aborted) throw new Sentence('It took longer than 20 minutes, so it was stopped. Ask for less at once.');
    if (trouble) throw new Sentence(troubleText(trouble, price));
    if (ended) throw ended instanceof Sentence ? ended : new Sentence(endText(ended));
    return isDone;
  } finally { rmSync(desk, { recursive: true, force: true }); }
}

try {
  const asked = askedIn(process.argv.slice(2));
  if (asked.is === 'way') tellWay(asked.save); else if (!await runAsk(asked)) process.exitCode = 1;
} catch (error) {
  console.error(withoutKeys(error instanceof Sentence ? error.message : 'Something went wrong that this command did not expect. Run it again.'));
  process.exitCode = 1;
}
