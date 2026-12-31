/**
 * Ask from the command line. The first word says what to do (docs/agents/ask-cli.md); a wish has none:
 *
 *   npm run ask -- --in <photo or folder> --out <new folder> --say "make the background white" [--with plan|key] [--most DOLLARS] [--yes]
 *   npm run ask -- look | line | guide | recipes | show | run | review | cards | failed | mend | keep …
 *   npm run ask -- python --in <photo or folder> --out <new folder> --say "…"
 *   npm run ask:way [-- plan|key]
 *
 * It ends with 0 when all is good, with 2 when some photos are to look at or were left, with 1 when it could not run. The way to Claude is the one
 * the app has saved; `--with` counts for one run. A key comes from ANTHROPIC_API_KEY alone.
 */
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline/promises';

import { ASK_WAY_COPY, wayOf, type AskWay } from '@/lib/automation/askWay/askWay';

import { appFolder, readAskWay, writeAskWay } from '../../../scripts/claudeKey/askWayChoice';
import { keyDeps } from '../../../scripts/claudeKey/claudeByKey';
import { keyAsker, planAsker, troubleText } from './askAskers';
import { macTools, openAskBox } from './askBox';
import { carryOut } from './askCarry';
import type { Hands } from './askHands';
import { keepAs } from './askKeepAs';
import { KEY_PLACE, RELAY_KEY, takeKey, withoutKeys } from './askKey';
import { mendOne } from './askMendOne';
import { priceOf } from './askWish';
import { askedIn, helpText, Sentence } from './askWords';

const key = takeKey(), price = priceOf(1), typed = process.argv.slice(2), isJson = typed.includes('--json');
/** With `--json` the rows go out alone, and what a person reads goes beside them. */
const say = (line: string): void => { (isJson ? console.error : console.log)(withoutKeys(line)); };
const hasCommand = (): boolean => (process.env.PATH ?? '').split(delimiter).some((folder) => { try { accessSync(join(folder, 'claude'), constants.X_OK); return folder !== ''; } catch { return false; } });
const nameOf: Readonly<Record<AskWay, string>> = { plan: 'your Claude plan', key: 'your API key' };

function tellWay(save: AskWay | null): void {
  if (save) try { writeAskWay(appFolder(), save); } catch { throw new Sentence(`The choice could not be saved in ${appFolder()}. Look whether that folder can be written to.`); }
  const chosen = readAskWay(appFolder());
  say(`Ask runs through ${nameOf[wayOf(chosen)]}, here and in the Mac app${chosen ? '' : '. Nobody has chosen yet'}.`);
  say(hasCommand() ? 'Claude plan: the claude command is here. A run says so if it is not signed in.' : 'Claude plan: the claude command is not here. Install Claude Code and sign in.');
  say(key ? `API key: there is one in ${KEY_PLACE}. ${ASK_WAY_COPY.usesKey(price)}` : `API key: put it into ${KEY_PLACE}. The one in the Mac app never leaves the app.`);
}

const halt = new AbortController();
const hands: Hands = {
  // npm starts this in the folder of the project; the person meant the one they are in.
  here: process.env.INIT_CWD ?? process.cwd(),
  told: { say, row: (row) => { if (isJson) console.log(withoutKeys(JSON.stringify(row))); } },
  terminal: process.stdin.isTTY && process.stdout.isTTY ? { ask: async (question) => { const lines = createInterface({ input: process.stdin, output: process.stdout }); try { return await lines.question(withoutKeys(question), { signal: halt.signal }); } finally { lines.close(); } } } : null,
  signal: halt.signal, openBox: openAskBox, macTools,
  savedWay: () => wayOf(readAskWay(appFolder())),
  wayTrouble: (way) => (way === 'key' && !key ? troubleText('no-key', price) : way === 'plan' && !hasCommand() ? troubleText('no-command', price) : null),
  askerFor: (way, mostUsd, desk, effort) => (way === 'key' ? keyAsker(key!, mostUsd, keyDeps(process.env), desk, effort) : planAsker(desk, effort)),
  relayAsker: (address, mostUsd, desk, effort) => keyAsker(RELAY_KEY, mostUsd, keyDeps({ GIMPSHOP_CLAUDE_API: address }), desk, effort),
  today: () => new Date().toISOString().slice(0, 10),
  openPage: (address) => { spawn('open', [address], { stdio: 'ignore', detached: true }).on('error', () => undefined).unref(); },
  joined: { mendOne, keepAs },
};

try {
  const asked = askedIn(typed);
  if (asked.is === 'way') tellWay(asked.save);
  else if (asked.is === 'help') console.log(helpText());
  else {
    process.once('SIGINT', () => { halt.abort(new Error('Stopped.')); });
    const { check, left } = await carryOut(asked, hands);
    if (check + left > 0) process.exitCode = 2;
  }
} catch (error) {
  const said = withoutKeys(error instanceof Sentence ? error.message : halt.signal.aborted ? 'Stopped.' : 'Something went wrong that this command did not expect. Run it again.');
  console.error(said);
  if (isJson) console.log(JSON.stringify({ is: 'sum', failed: said }));
  process.exitCode = 1;
}
