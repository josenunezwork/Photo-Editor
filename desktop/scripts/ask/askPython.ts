/** `npm run ask -- python`: a wish done by one Python program that Claude writes and that runs in stages in the desk's lock on this Mac (pydesk/oneGo.ts). */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import type { ModelAsk } from '@/lib/automation/askChain/types';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { ASK_WAY_COPY } from '@/lib/automation/askWay/askWay';
import { countNoun } from '@/lib/shell/copyFormat';

import { apiAddress } from '../../../scripts/claudeKey/claudeByKey';
import { loadHandImage } from '../../../scripts/hand/io';
import { lacksDesk } from '../pydesk/lockedPython';
import type { LadderRan } from '../pydesk/ladder';
import { goInOneGo } from '../pydesk/oneGo';
import { handedBy, programText } from '../pydesk/ownProgram';
import type { AskModel } from '../pydesk/resultEye';
import { troubleText, type Asker } from './askAskers';
import { openOut, photosIn } from './askFiles';
import type { Counts, Hands } from './askHands';
import { ladderOf } from './askLadder';
import { agreed, ceilingOf } from './askMoney';
import { bindFolder } from './askProgram';
import { HIDDEN } from './askRecord';
import { Sentence, type Asked } from './askWords';

const RUN_MS = 20 * 60_000, PRICE = { aboutUsd: 0.1, mostUsd: 0.6 }, WORDS = /\.(?:csv|tsv|txt|json|md)$/iu, MOST_WORDS_FILE = 256 * 1024;

/** The desk's questions, asked as every question of this command is: words and pictures in the order they are said. `lead` writes on a plan: it made the fewest wrong pictures of all that were tried. */
export function askedOver({ ask }: Pick<Asker, 'ask'>, writer: ModelAsk['model'], looker: ModelAsk['model'] = 'small'): AskModel {
  return async ({ page, said, to }, signal) => {
    const files = said.flatMap((one) => (typeof one === 'string' ? [] : [one.jpeg]));
    let n = 0;
    const words = said.map((one) => (typeof one === 'string' ? one : `[picture ${(n += 1).toString()}]`)).join('\n');
    const pictures = files.map((file) => { const { data, height, width } = loadHandImage(file).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; });
    return ask({ for: 'desk', isLook: true, model: to === 'writer' ? writer : looker, page, words, pictures }, signal);
  };
}

export async function askPython(asked: Extract<Asked, { is: 'python' }>, { askerFor, deskTools, here, relayAsker, savedWay, signal: stop, terminal, told, wayTrouble }: Hands): Promise<Counts> {
  const { redo, relay } = asked, way = asked.way ?? savedWay(), ladder = asked.ladder ? ladderOf({ ...asked.ladder, wish: asked.wish }, relay, { askerFor, relayAsker, wayTrouble }) : null, trouble = lacksDesk() ?? (ladder ? ladder.trouble : relay ? null : wayTrouble(way));
  if (trouble) throw new Sentence(trouble);
  try { if (relay) apiAddress({ GIMPSHOP_CLAUDE_API: relay }); } catch { throw new Sentence('After --relay comes an address on this computer, like http://127.0.0.1:8080.'); }
  const given = photosIn(resolve(here, asked.given)), out = openOut(resolve(here, asked.out), given);
  if (readdirSync(out).some((name) => name !== '.DS_Store')) throw new Sentence(`There are files in ${out} already. Name a new folder after --out.`);
  const texts = given.left.filter((name) => WORDS.test(name) && statSync(join(given.folder, name)).size <= MOST_WORDS_FILE), others = given.left.filter((name) => !texts.includes(name));
  if (others.length) told.say(`Left out: ${others.join(', ')}. This takes photos and files of words.`);
  const mostUsd = ceilingOf(PRICE.mostUsd, asked), to = ladder ? ladder.to : relay ? `the relay at ${relay}` : 'Claude', cost = ladder ? ladder.cost(mostUsd) : relay ? `The relay is asked for at most ${moneyText(mostUsd)}.` : way === 'key' ? ASK_WAY_COPY.usesKey({ aboutUsd: Math.min(PRICE.aboutUsd, mostUsd), mostUsd }) : `${ASK_WAY_COPY.usesPlan} It costs no money.`;
  await agreed(`${countNoun(given.names.length, 'photo')}. Your words${texts.length ? `, what stands in ${texts.join(', ')},` : ''} and small pictures of ${given.names.length === 1 ? 'it' : 'them'} and of what is made go to ${to}. ${cost}`, asked, terminal, told);

  const desk = mkdtempSync(join(tmpdir(), 'gimpshop-ask-')), late = AbortSignal.timeout(RUN_MS), at = (name: string): string => join(given.folder, name), folder = join(out, HIDDEN, 'python'), bind = (names: readonly string[]): void => { bindFolder(folder, resolve(here, asked.given), out, names); }, from = Date.now();
  bind([]);
  try {
    const climb = ladder?.open(mostUsd, desk, askedOver, { photos: given.names.length, signal: AbortSignal.any([stop, late]) }) ?? null, spent = (): string => (relay && !climb ? `The relay's answers would have cost ${moneyText(asker.usd())}.` : asker.cost());
    const asker = climb ?? (relay ? relayAsker(relay, mostUsd, desk, 'medium') : askerFor(way, mostUsd, desk, 'medium'));
    let ran: Omit<LadderRan, 'ladder'>;
    try {
      const run = { ...(redo ? { redoFor: redo } : {}), wish: asked.wish, photos: given.names.map(at), texts: texts.map(at), folder, tools: await deskTools(join(out, HIDDEN, 'cuts')), signal: AbortSignal.any([stop, late]), onStep: (step: string) => { told.say(step); } };
      ran = climb ? await climb.go(run) : { ...await goInOneGo({ ...run, ask: askedOver(asker as Asker, !relay && way === 'plan' ? 'lead' : 'large') }), folder };
    } catch (error) {
      told.say(spent());
      const failed = asker.trouble();
      throw stop.aborted ? new Sentence('Stopped.') : late.aborted ? new Sentence('It took longer than 20 minutes, so it was stopped. Ask for less at once.') : failed ? new Sentence(troubleText(failed, PRICE)) : error;
    }
    const { question = null } = ran.end as { readonly question?: string | null }, { end: { doubts, end, files, note }, record: { answers, program, ran: stages, redos } } = ran, tools = await deskTools(join(out, HIDDEN, 'cuts')), isMade = files.length > 0;
    const handed = isMade ? await handedBy({ folder: ran.folder, given: [...given.names, ...texts].map(at), tools, signal: stop }, { program, files, note, isStraight: stages.length === program.length }).finally(() => { tools.close(); }) : { files: [], beside: [] };
    for (const { name, path } of [...handed.files, ...handed.beside]) { mkdirSync(dirname(join(out, name)), { recursive: true }); copyFileSync(path, join(out, name)); }
    bind([...handed.files, ...handed.beside].map(({ name }) => name));
    for (const { name } of handed.files) told.say(`Saved: ${join(out, name)}`);
    for (const { name } of handed.beside) told.say(`Saved with it, and looked at by nobody: ${join(out, name)}`);
    if (note && question === null) told.say(note);
    told.say(end === 'done' ? 'Done: nothing was found against it.' : question !== null ? `It asks: ${question} Put your answer into --say with your wish, then run it again.` : end === 'refused' ? 'Nothing was made.' : `In doubt. What was found against it:\n${doubts.map((one) => `- ${one}`).join('\n')}`);
    if (isMade) { writeFileSync(join(folder, 'program.py'), programText(program)); told.say(`Its program, for going on by hand with --run: ${join(folder, 'program.py')}`); }
    told.say(spent());
    told.row({ is: 'python', end, files: [...handed.files, ...handed.beside].map(({ name }) => name), unseen: handed.beside.map(({ name }) => name), note, question, doubts, stages: stages.length, redos: redos.length, answers: answers.length, cents: Math.round(asker.usd() * 10_000) / 100, seconds: Math.round((Date.now() - from) / 100) / 10, record: ran.folder, ...(climb ? { ladder: join(folder, 'ladder.json') } : {}) });
    return { good: Number(end === 'done'), check: Number(end === 'in doubt'), left: Number(end === 'refused') };
  } finally { rmSync(desk, { recursive: true, force: true }); }
}
