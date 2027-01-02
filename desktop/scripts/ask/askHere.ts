/** The real hands of this Mac, for every word of `npm run ask` but a program of one's own: that one needs few of them, and to load them all takes seconds (askCli.ts). */
import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline/promises';

import { ASK_WAY_COPY, wayOf, type AskWay } from '@/lib/automation/askWay/askWay';

import { appFolder, readAskWay, writeAskWay } from '../../../scripts/claudeKey/askWayChoice';
import { keyDeps } from '../../../scripts/claudeKey/claudeByKey';
import { findAgyCommand } from '../../../scripts/claudeKey/geminiByAgy';
import { googleKeyDeps } from '../../../scripts/claudeKey/geminiByKey';
import { usualAhead, usualMask } from '../askHarness/deskCutters';
import { cutsMadeBy, withKeptCuts } from '../askHarness/keptCuts';
import { deskTools } from '../askHarness/pyDeskTools';
import { finderByWordsHere } from '../askHarness/shellModels';
import { agyHeliumAsker, googleKeyAsker, keyAsker, planAsker, troubleText } from './askAskers';
import { macTools, openAskBox } from './askBox';
import { carryOut } from './askCarry';
import { pressHeard, type Counts, type Hands } from './askHands';
import { keepAs } from './askKeepAs';
import { KEY_PLACE, RELAY_KEY } from './askKey';
import { mendOne } from './askMendOne';
import { cliPictureRoad } from './askPictureRoad';
import { forTerminal } from './askPlain';
import { paidByHere } from './askSignIn';
import { priceOf } from './askWish';
import { Sentence, type Asked } from './askWords';

const price = priceOf(1);
export function hasClaudeCommand(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.PATH ?? '').split(delimiter).some((folder) => {
    if (!folder) return false;
    const candidate = join(folder, 'claude');
    try {
      if (!statSync(candidate).isFile()) return false;
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}
const nameOf: Readonly<Record<AskWay, string>> = { plan: 'your Claude plan', key: 'your API key' };

export function tellWay(save: AskWay | null, key: string | null, say: (line: string) => void): void {
  if (save) try { writeAskWay(appFolder(), save); } catch { throw new Sentence(`The choice could not be saved in ${appFolder()}. Look whether that folder can be written to.`); }
  const chosen = readAskWay(appFolder());
  say(`Ask runs through ${nameOf[wayOf(chosen)]}, here and in the Mac app${chosen ? '' : '. Nobody has chosen yet'}.`);
  say(hasClaudeCommand() ? 'Claude plan: the claude command is here. A run says so if it is not signed in.' : 'Claude plan: the claude command is not here. Install Claude Code and sign in.');
  say(key ? `API key: there is one in ${KEY_PLACE}. ${ASK_WAY_COPY.usesKey(price)}` : `API key: put it into ${KEY_PLACE}. The one in the Mac app never leaves the app.`);
}

export function carryOutHere(asked: Exclude<Asked, { is: 'way' | 'help' }>, keys: { readonly claude: string | null; readonly google: string | null }, { here, signal, told }: Pick<Hands, 'here' | 'signal' | 'told'>): Promise<Counts> {
  const { claude: key, google } = keys;
  return carryOut(asked, {
    here, signal, told,
    terminal: process.stdin.isTTY && process.stdout.isTTY ? { ask: async (question) => { const lines = createInterface({ input: process.stdin, output: process.stdout }).on('SIGINT', () => { process.stdout.write('\n'); process.kill(process.pid, 'SIGINT'); }); try { return await lines.question(forTerminal(question), { signal }); } catch (error) { if (signal.aborted) throw error; process.stdout.write('\n'); return ''; } finally { lines.close(); } } } : null,
    // Ctrl-C ends a box that is being opened, too, and that says nothing of this Mac.
    openBox: () => openAskBox().catch(async (error: unknown) => { await pressHeard(); signal.throwIfAborted(); throw error; }), macTools: (masks) => macTools(masks, usualMask), deskTools: async (masks, complete) => { const [byWords, madeBy] = await Promise.all([finderByWordsHere(), cutsMadeBy().catch(() => null)]); return withKeptCuts(deskTools(masks, byWords, undefined, undefined, complete), madeBy); }, cutterAhead: usualAhead,
    pictureRoad: (options) => cliPictureRoad({ ...options, googleKey: google }),
    savedWay: () => wayOf(readAskWay(appFolder())),
    wayTrouble: (way) => (way === 'key' && !key ? troubleText('no-key', price) : way === 'plan' && !hasClaudeCommand() ? troubleText('no-command', price) : null),
    paidBy: paidByHere,
    askerFor: (way, mostUsd, desk, paidBy, effort, purse) => (way === 'key' ? keyAsker(key!, mostUsd, keyDeps(process.env), desk, effort, purse) : planAsker(desk, paidBy, effort)),
    relayAsker: (address, mostUsd, desk, effort, purse) => keyAsker(RELAY_KEY, mostUsd, keyDeps({ GIMPSHOP_CLAUDE_API: address }), desk, effort, purse),
    hasGoogleKey: () => google !== null,
    googleAsker: (mostUsd, desk, purse) => googleKeyAsker(google!, mostUsd, googleKeyDeps(process.env), desk, purse),
    hasAgyCommand: () => findAgyCommand(process.env) !== null,
    agyAsker: (desk) => agyHeliumAsker(desk),
    today: () => new Date().toISOString().slice(0, 10),
    openPage: (address) => { spawn('open', [address], { stdio: 'ignore', detached: true }).on('error', () => undefined).unref(); },
    joined: { mendOne, keepAs },
  });
}
