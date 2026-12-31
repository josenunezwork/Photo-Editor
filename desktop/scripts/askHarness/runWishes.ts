/**
 * Measures a model on wishes, with the app's own way from a wish to a program: the same looks at the files, the same page and
 * words, the same loop (src/lib/automation/program) and, for a connected model, the same start of its command. Then the
 * wish's own judge decides, over the first result, too.
 *
 *   npx vite-node desktop/scripts/askHarness/runWishes.ts -- --wishes <folder of wishes> --out <folder>
 *     [--source claude] [--model <name>] [--effort low|medium|high] [--look never|worth|always]  each instead of the row in writerGears.ts
 *     [--writer '<command>']    a model the app has no door to: the task comes on standard input, the pictures' paths in
 *                               $ASK_PICTURES, a line for each; it prints its answer, alone or as JSON with its own token count
 *     [--as-in-the-app]         the form a judge needs of a bare answer stands in the person's own words, as a test types it there
 *     [--draw 12 --lot <word>]  that many wishes by lot, the same ones for the same word
 *     [--only F01,F02]          these wishes alone
 *     [--at-once 4] [--writer-seconds 120]
 *     [--looker <file>]  somebody else looks close at each finished picture (secondLook.ts): the small model, asked through this
 *       file as jobs in steps ask theirs, and again at the photos an answer speaks of; a doubt leads to one more program, and what is still in doubt stands in the reply
 *     [--next '<command>']  the next model, as --writer: it writes when two programs broke, or a mend did not settle a doubt
 *     [--cap 1]  the most dollars all looks of this run may cost
 *
 * Every wish is written down as soon as it is judged: the same command again goes on where a run was stopped, and pays for
 * no wish twice. The writer starts in a folder with a number for a name; it is never told the wish's id, its judge or its
 * truth, and it runs without tools. Whatever is sent goes to its provider, on the account of whoever starts this.
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';
import { lookAtFiles, lookAtOutcome, lookLarge, wordsInFiles, type LookTools } from '@/lib/automation/program/programLook';
import { firstThree, picturesFor, programIn, promptFor, type ProgramTask } from '@/lib/automation/program/programTask';
import { writeProgram, WriterError, type AskWriter } from '@/lib/automation/program/writeProgram';
import { gearOf, type WriterGear } from '@/lib/automation/program/writerGears';

import { saveHandImage } from '../../../scripts/hand/io';
import { openBox } from './boxPort';
import { takeSecrets } from './chainPorts';
import { connectedWriter } from './connectedWriter';
import { Purse } from './purse';
import { secondLook } from './secondLook';
import { factsOf, filesIn, isFolder, leaveFolder, readGiven } from './wishFolder';
import { askWriter, commandWriter } from './writer';

const TREE = resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), KIT = join(TREE, 'src/lib/automation/programBox/kit'), PROGRAM = join(TREE, 'src/lib/automation/program');
const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: {
  wishes: { type: 'string' }, source: { type: 'string', default: 'claude' }, model: { type: 'string' }, effort: { type: 'string' }, look: { type: 'string' }, writer: { type: 'string' }, 'as-in-the-app': { type: 'boolean', default: false }, out: { type: 'string' }, draw: { type: 'string' }, only: { type: 'string' }, lot: { type: 'string', default: 'lot' }, 'at-once': { type: 'string', default: '1' }, 'writer-seconds': { type: 'string', default: '120' }, looker: { type: 'string' }, next: { type: 'string' }, cap: { type: 'string', default: '1' },
} });
if (!args.wishes || !args.out) throw new Error('Usage: runWishes.ts -- --wishes <folder> --out <folder>');
const row = gearOf(args.source), gear: WriterGear = { ...row, ...(args.model ? { model: args.model } : {}), ...(args.effort ? { effort: args.effort as WriterGear['effort'] } : {}), look: args.look === 'always' || args.look === 'worth' || args.look === 'never' ? args.look : row.look };
const ask = args.writer ? commandWriter(args.writer) : connectedWriter(args.source, { ...(gear.model ? { model: gear.model } : {}), ...(gear.effort ? { effort: gear.effort } : {}) });
const askNext = args.next ? commandWriter(args.next) : ask;
const writer = `${args.writer ?? [args.source, gear.model, gear.effort].filter(Boolean).join(' ')}, look ${gear.look}${args['as-in-the-app'] ? ', as in the app' : ''}${args.looker ? `, looker ${args.looker}` : ''}${args.next ? `, next ${args.next}` : ''}`;
const wishes = resolve(args.wishes), out = resolve(args.out), sha = (...texts: (string | Uint8Array)[]): string => { const hash = createHash('sha256'); for (const text of texts) hash.update(text); return hash.digest('hex').slice(0, 10); };
mkdirSync(out, { recursive: true });

const page = readFileSync(join(KIT, 'PAGE.md'), 'utf8');
const versions = {
  page: sha(page), commands: sha(...readdirSync(KIT).filter((name) => /(?<!\.test)\.ts$/u.test(name)).sort().map((name) => readFileSync(join(KIT, name)))),
  way: sha(...['../programBox/leftOver.ts', '../programBox/manyNames.ts', 'programLook.ts', 'programTask.ts', '../programBox/seenWords.ts', 'writeProgram.ts'].map((name) => readFileSync(join(PROGRAM, name))), ...(args.looker ? ['askLook/again.ts', 'askLook/checked.ts', 'askLook/done.ts', 'askLook/look.ts', 'askLook/pairs.ts', 'askLook/signs.ts', 'askLook/told.ts', 'askLook/weighed.ts', 'askChain/shown.ts'].map((name) => readFileSync(join(PROGRAM, '..', name))) : [])),
  commit: execFileSync('git', ['-C', TREE, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8' }).trim(),
};

/** The run's own diary: what was measured, then a line for each wish. */
const diary = join(out, 'rows.jsonl'), measured = JSON.stringify({ writer, wishes, lot: args.lot, page: versions.page, commands: versions.commands, way: versions.way });
if (!existsSync(diary)) writeFileSync(diary, `${measured}\n`);
const [begunWith, ...judged] = readFileSync(diary, 'utf8').split('\n').filter(Boolean);
if (begunWith !== measured) throw new Error(`${out} holds a run with another writer, page, kit, harness or lot. Give a new folder.`);

interface Row {
  id: string; number: number; verdict: 'RIGHT' | 'WRONG'; did: string; tries: number; /** Of the tries before the last: what went back to the writer. */ wentBack: string[];
  /** What it did when it saw its own result, and what the judge said of the first one. */ check: 'none' | 'kept' | 'again' | 'again, in vain'; first: 'RIGHT' | 'WRONG';
  /** What somebody else said who looked close, what the judge said before that, and its dollars. Only with --looker. */ look?: 'fine' | 'mended' | 'doubt' | 'unseen'; beforeLook?: 'RIGHT' | 'WRONG'; lookUsd?: number; /** What our own code still found odd when its writer was done. */ signs?: number;
  trouble: string | null; /** Programs the next model wrote. */ nexts: number; tokensIn: number; tokensOut: number; isEstimate: boolean; writerMs: number; boxMs: number;
}

// The key goes to the one who looks, never to the box; the writer's command brings its own.
const forLooker = args.looker ? takeSecrets() : {}, purse = new Purse(join(out, 'looks.jsonl'), { claude: Number(args.cap), pictures: 0 });
const { port, close } = await openBox();
let boxIsFree: Promise<unknown> = Promise.resolve();
/** One box: programs of wishes that run side by side wait for each other. */
const inBox = <T,>(work: () => Promise<T>): Promise<T> => { const mine = boxIsFree.then(work); boxIsFree = mine.catch(() => undefined); return mine; };
/** On a Mac with too much to do the box opens too late or falls silent. That says nothing about a program: it runs again, and at last the wish stays without a verdict. */
async function steadily<T>(work: () => Promise<T>): Promise<T> {
  for (let again = 0; ; again += 1) {
    try { return await work(); } catch (error) {
      if (!(error instanceof ProgramBoxError) || !['busy', 'crashed', 'unavailable'].includes(error.code)) throw error;
      if (again >= 9) throw new Error(`The box broke ten times: ${error.code}.`);
      await new Promise((resolve) => { setTimeout(resolve, 4000 * (again + 1)); });
    }
  }
}

async function judge(home: string, left: string): Promise<'RIGHT' | 'WRONG'> {
  const { stdout } = await promisify(execFile)('python3', [join(wishes, '../lib/judge.py'), home, left], { env: { ...process.env, WISH_TREE: TREE } });
  return stdout.trim().endsWith('RIGHT') ? 'RIGHT' : 'WRONG';
}

async function runWish(id: string, number: number, desk: string): Promise<Row> {
  const home = join(wishes, id), given = join(home, 'in'), wish = JSON.parse(readFileSync(join(home, 'wish.json'), 'utf8')) as { words: string; reply: string };
  const row: Row = { id, number, verdict: 'WRONG', did: 'nothing', tries: 0, wentBack: [], check: 'none', first: 'WRONG', trouble: null, nexts: 0, tokensIn: 0, tokensOut: 0, isEstimate: false, writerMs: 0, boxMs: 0 };
  const own = join(desk, number.toString()), all = filesIn(given).map((name) => ({ name })), three = firstThree(all), names = (three ?? all).map(({ name }) => name);
  mkdirSync(own, { recursive: true });
  const opened = new Set<string>();
  const tools: LookTools = {
    port, readFile: (name) => Promise.resolve(readGiven(given, name)),
    jpeg: async ({ bytes, height, width }) => { const path = join(own, 'seen.jpg'); await saveHandImage(path, width, height, bytes, { quality: 88 }); return new Uint8Array(readFileSync(path)); },
  };
  const runOver = async (files: readonly string[], program: string): Promise<ProgramBoxOutcome> => {
    const from = Date.now();
    try { return await steadily(() => runProgramInBox(port, { folder: { files, open: null }, program, readFile: (name) => { opened.add(name); return tools.readFile(name); }, readFacts: (name) => factsOf(given, name) })); } finally { row.boxMs += Date.now() - from; }
  };
  const runNamed = async (files: readonly string[], program: string): Promise<ProgramBoxOutcome> => {
    row.tries += 1;
    // Every program stays beside its result: a miss can only be understood with it.
    mkdirSync(join(out, 'programs', id), { recursive: true });
    writeFileSync(join(out, 'programs', id, `${row.tries.toString()}.js`), program);
    return runOver(files, program);
  };
  let outcome: ProgramBoxOutcome | null = null, first: ProgramBoxOutcome | null = null, asked = 0, answers = 0, unlooked: ProgramBoxOutcome | null = null, rests: unknown = null;
  try {
    const { pictures, words } = await inBox(() => steadily(() => lookAtFiles(tools, names)));
    const task: ProgramTask = { ...(args['as-in-the-app'] ? { words: `${wish.words} What I expect back: ${wish.reply}. A bare answer goes into \`value\`, in just that form.` } : { words: wish.words, reply: wish.reply }), about: words, pictures: pictures.length, ...(three ? { allFiles: all.length } : {}) };
    const askFor: AskWriter = async (prompt, sent, _signal, who) => {
      asked += 1; if (who === 'large') row.nexts += 1;
      const { isEstimate, ms, text, tokensIn, tokensOut } = await askWriter(who === 'large' ? askNext : ask, join(own, `try-${asked.toString()}`), prompt, sent, Number(args['writer-seconds']));
      row.tokensIn += tokensIn; row.tokensOut += tokensOut; row.writerMs += ms; row.isEstimate ||= isEstimate;
      return text;
    };
    const written = await writeProgram({
      page, pictures, look: gear.look, signal: new AbortController().signal, onStep: () => undefined,
      task, ask: askFor,
      run: (program) => inBox(async () => {
        try { const ran = await runNamed(names, program); if (ran.answer) { first ??= ran; answers += 1; } else row.wentBack.push('looked'); return ran; }
        catch (error) { if (error instanceof ProgramBoxError) row.wentBack.push(`${error.code} ${error.detail}`.slice(0, 300)); throw error; }
      }),
      lookAt: (made) => inBox(() => steadily(() => lookAtOutcome(tools, names, made))), lookLarge: (made, numbers) => inBox(() => lookLarge(tools, made, numbers)),
    });
    // More than ten pictures: the person sees three, and then lets the same program do all.
    outcome = !written.outcome.answer ? null : three && written.outcome.answer.did === 'done' ? await inBox(() => runOver(all.map(({ name }) => name), written.program)) : written.outcome;
    if (gear.look === 'always' || answers > 1 || asked > row.tries) row.check = written.outcome === first ? 'kept' : 'again';
    if (three) first = outcome;
    unlooked = outcome;
    row.signs = written.doubts.length;
    if (args.looker && outcome?.answer?.did === 'done') {
      const names = all.map(({ name }) => name), cameOut = async (made: ProgramBoxOutcome): Promise<string> => (await inBox(() => steadily(() => lookAtOutcome(tools, names, made)))).words;
      const seen = await secondLook({ wish: wish.words, given, first: { outcome, program: written.program }, opened, asker: resolve(args.looker), env: forLooker, purse, cameOut, about: async () => [task.about, await inBox(() => steadily(() => wordsInFiles(tools, names)))].filter(Boolean).join('\n'), kept: written.doubts, desk: join(out, 'looks', id), anew: async (from, doubt, close, who) => {
        const seen = close ? [{ jpeg: await tools.jpeg({ ...close, bytes: new Uint8Array(close.data) }), width: close.width, height: close.height }] : [], earlier = [{ program: from.program, happened: doubt, pictures: seen }];
        const text = await askFor(promptFor(page, task, earlier, 1), picturesFor(pictures, earlier), new AbortController().signal, who), program = programIn(text);
        if (program === '') return null;
        try { const made = await inBox(() => runNamed(names, program)); return { outcome: made, program }; } catch (error) { if (error instanceof ProgramBoxError) return null; throw error; }
      } });
      outcome = seen.outcome; rests = seen.rests; row.look = seen.look; row.lookUsd = seen.usd;
    }
  } catch (error) {
    if (error instanceof ProgramBoxError || (error instanceof WriterError && (error.code === 'no-program' || error.code === 'not-kept'))) { if (first) row.check = 'again, in vain'; }
    else row.trouble = error instanceof Error ? error.message : String(error);
  }
  const last = join(out, 'left', id), before = join(out, 'first', id);
  row.did = outcome?.answer?.did ?? 'nothing';
  try {
    // Only a run that was stopped between here and its line in the diary leaves one.
    for (const [folder, made] of [[last, outcome], [before, outcome === first ? null : first]] as const) { rmSync(folder, { recursive: true, force: true }); if (made || folder === last) await leaveFolder(given, folder, made, folder === last ? rests : null); }
    row.verdict = await judge(home, last);
    row.first = outcome === first ? row.verdict : await judge(home, before);
    if (row.look) {
      const folder = join(out, 'unlooked', id);
      rmSync(folder, { recursive: true, force: true });
      if (outcome !== unlooked) await leaveFolder(given, folder, unlooked);
      row.beforeLook = outcome === unlooked ? row.verdict : await judge(home, folder);
    }
  } catch (error) { row.trouble ??= `The judge stopped: ${error instanceof Error ? error.message.slice(-300) : ''}`; }
  // A writer that did not answer is no verdict on the model: the next run asks again.
  if (!row.trouble) appendFileSync(diary, `${JSON.stringify(row)}\n`);
  console.log(`${row.verdict}  ${id}  ${row.did}, ${row.tries.toString()} ${row.tries === 1 ? 'program' : 'programs'}, check: ${row.check}${row.first === row.verdict ? '' : ` (first ${row.first})`}${row.look ? `, look: ${row.look}${row.beforeLook === row.verdict ? '' : ` (before ${row.beforeLook!})`}` : ''}, ${row.tokensIn.toString()} in, ${row.tokensOut.toString()} out${row.isEstimate ? ' (estimated)' : ''}, box ${row.boxMs.toString()} ms${row.trouble ? `, ${row.trouble}` : ''}`);
  return row;
}

try {
  const only = args.only?.split(','), all = readdirSync(wishes).filter((id) => (only?.includes(id) ?? true) && isFolder(join(wishes, id)) && existsSync(join(wishes, id, 'wish.json')));
  // The order is by lot, so that a number says nothing about the wish.
  const drawn = all.map((id) => ({ id, by: sha(args.lot, id) })).sort((a, b) => (a.by < b.by ? -1 : 1)).slice(0, args.draw ? Number(args.draw) : all.length);
  const desk = mkdtempSync(join(tmpdir(), 'ask-writer-')), rows: Row[] = judged.map((line) => JSON.parse(line) as Row).filter(({ id }) => drawn.some((one) => one.id === id)), next = [...drawn.entries()].filter(([, { id }]) => !rows.some((row) => row.id === id));
  console.log(`${drawn.length.toString()} wishes, ${rows.length.toString()} of them judged before, page ${versions.page}, commands ${versions.commands}, writer's folders in ${desk}`);
  let silent = 0;
  await Promise.all(Array.from({ length: Math.max(1, Number(args['at-once'])) }, async () => {
    for (let one = next.shift(); one; one = next.shift()) {
      const row = await runWish(one[1].id, one[0] + 1, desk);
      rows.push(row);
      silent = row.trouble && !row.tokensOut ? silent + 1 : 0;
      // The writer's account is at its limit, or it cannot be reached: what is left stays for the next run.
      if (silent >= 3) next.length = 0;
    }
  }));
  if (silent >= 3) console.log('Stopped: the writer gave no answer three times in a row. The same command goes on from here.');
  rows.sort((a, b) => a.number - b.number);
  const right = rows.filter(({ verdict }) => verdict === 'RIGHT'), sum = (key: 'tokensIn' | 'tokensOut'): number => rows.reduce((total, row) => total + row[key], 0);
  const summary = {
    writer, ...versions, wishes: rows.length, right: right.length, withTrouble: rows.filter(({ trouble }) => trouble).length, rightAtFirstTry: right.filter(({ tries }) => tries === 1).length, rightBeforeTheCheck: rows.filter(({ first }) => first === 'RIGHT').length, writtenAgain: rows.filter(({ check }) => check.startsWith('again')).length, tokensIn: sum('tokensIn'), tokensOut: sum('tokensOut'),
    tokensForEachRight: right.length ? Math.round((sum('tokensIn') + sum('tokensOut')) / right.length) : null, tokensAreEstimated: rows.some(({ isEstimate }) => isEstimate),
  };
  writeFileSync(join(out, 'results.json'), JSON.stringify({ ...summary, rows }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
} finally { close(); }
