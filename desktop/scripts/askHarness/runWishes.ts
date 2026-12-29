/**
 * Measures a model on wishes: it is given the wish, small pictures, the short layer lists, and the page of commands; its
 * program runs in the Mac app's program box; what went wrong goes back to it at most twice. What came out is shown to it
 * before it counts: it keeps it, or writes again (at most twice) and then
 * keeps the best of them. Then the wish's own judge decides, over the first result, too.
 *
 *   npx vite-node desktop/scripts/askHarness/runWishes.ts -- --wishes <folder of wishes> --writer '<command>' --out <folder>
 *     [--draw 12 --lot <word>]  that many wishes by lot, the same ones for the same word
 *     [--at-once 4] [--writer-seconds 300]
 *     [--looker <file>]  somebody else looks close at each finished picture (secondLook.ts): the small model, asked through this
 *       file as jobs in steps ask theirs; a doubt leads to one more program, and what is still in doubt stands in the reply
 *
 * Every wish is written down as soon as it is judged: the same command again goes on where a run was stopped, and pays for
 * no wish twice.
 *
 * The writer is any shell command: the task comes on its standard input, the pictures' paths in $ASK_PICTURES (a line for
 * each, empty when there is none; $ASK_PICTURE is the first), and it prints a program, alone or as JSON with its own token count. It starts in a folder with a number for a
 * name; it is never told the wish's id, its judge or its truth. A writer with tools of its own must run without them.
 * For Claude models there is claudeWriter.mjs beside this file. Whatever the writer sends goes to its provider, at its cost.
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { PROGRAM_BOX_LIMITS, ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/generalImage/capability/programBox';
import { runProgramInBox } from '@/lib/automation/generalImage/capability/programBoxRun';

import { openBox } from './boxPort';
import { takeSecrets } from './chainPorts';
import { secondLook } from './secondLook';
import { whatCameOut } from './whatCameOut';
import { factsOf, filesIn, glanceAt, isFolder, leaveFolder, readGiven } from './wishFolder';
import { askWriter, picturesFor, promptFor, type EarlierTry } from './writer';

const TREE = resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), KIT = join(TREE, 'desktop/src/codeBox/kit'), PROGRAMS = 3, AGAIN = 2;
const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: {
  wishes: { type: 'string' }, writer: { type: 'string' }, out: { type: 'string' }, draw: { type: 'string' }, lot: { type: 'string', default: 'lot' }, 'at-once': { type: 'string', default: '1' }, 'writer-seconds': { type: 'string', default: '300' }, looker: { type: 'string' },
} });
if (!args.wishes || !args.writer || !args.out) throw new Error("Usage: runWishes.ts -- --wishes <folder> --writer '<command>' --out <folder>");
const wishes = resolve(args.wishes), out = resolve(args.out), writer = args.writer, sha = (...texts: (string | Uint8Array)[]): string => { const hash = createHash('sha256'); for (const text of texts) hash.update(text); return hash.digest('hex').slice(0, 10); };
mkdirSync(out, { recursive: true });

const page = readFileSync(join(KIT, 'PAGE.md'), 'utf8');
const versions = {
  page: sha(page), commands: sha(...readdirSync(KIT).filter((name) => /(?<!\.test)\.ts$/u.test(name)).sort().map((name) => readFileSync(join(KIT, name)))),
  harness: sha(...['runWishes.ts', 'whatCameOut.ts', 'wishFolder.ts', 'writer.ts'].map((name) => readFileSync(join(TREE, 'desktop/scripts/askHarness', name))), ...(args.looker ? ['askLook/done.ts', 'askLook/look.ts', 'askLook/pairs.ts', 'askLook/signs.ts', 'askChain/shown.ts'].map((name) => readFileSync(join(TREE, 'src/lib/automation', name))) : [])),
  commit: execFileSync('git', ['-C', TREE, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8' }).trim(),
};

/** The run's own diary: what was measured, then a line for each wish. */
const diary = join(out, 'rows.jsonl'), measured = JSON.stringify({ writer, looker: args.looker, wishes, lot: args.lot, page: versions.page, commands: versions.commands, harness: versions.harness });
if (!existsSync(diary)) writeFileSync(diary, `${measured}\n`);
const [begunWith, ...judged] = readFileSync(diary, 'utf8').split('\n').filter(Boolean);
if (begunWith !== measured) throw new Error(`${out} holds a run with another writer, page, kit, harness or lot. Give a new folder.`);

interface Row {
  id: string; number: number; verdict: 'RIGHT' | 'WRONG'; did: string; tries: number; /** Of the tries before the last: what went back to the writer. */ wentBack: string[];
  /** What it did when it saw its own result, and what the judge said of the first one. */ check: 'none' | 'kept' | 'again' | 'again, in vain'; first: 'RIGHT' | 'WRONG';
  /** What somebody else said who looked close, what the judge said before that, and its dollars. Only with --looker. */ look?: 'fine' | 'mended' | 'doubt'; beforeLook?: 'RIGHT' | 'WRONG'; lookUsd?: number;
  trouble: string | null; tokensIn: number; tokensOut: number; isEstimate: boolean; writerMs: number; boxMs: number;
}

/** What a failure or a look says to the writer: the kit's own sentence and what the program printed. Who may read it: docs/adr/draft-askharness.md. */
function happenedIn(error: ProgramBoxError, printed: string): string {
  const seen = printed ? ` It printed:\n${printed}` : ' It printed nothing.';
  const why = { time: `It took too long and was stopped: a program has ${PROGRAM_BOX_LIMITS.seconds.toString()} seconds, and up to ${PROGRAM_BOX_LIMITS.secondsPerStep.toString()} more for each file it reads. Work on smaller pictures, or look at some of the files first.`, memory: `It took more than ${(PROGRAM_BOX_LIMITS.memoryBytes / 1024 ** 3).toString()} GB of memory and was stopped. Keep fewer pictures at once, or smaller ones.`, result: `Its result was refused: ${error.detail}.`, input: `This is too much for one program: ${PROGRAM_BOX_LIMITS.files.toString()} files at most, and 480 MB for each.` }[error.code as 'time'] ?? error.detail;
  const hint = /SyntaxError: (?:Unexpected (?:identifier|string)|Invalid or unexpected|missing \))/u.test(why) ? ' Often an apostrophe ends a text too early: write such sentences in “…” quotes or backticks.' : /Cannot access '\w+' before|TypeError: \w+ is not a function/u.test(why) ? ' A name of the page that you give to something of your own is no command any more: choose another name for yours.' : /ReferenceError/u.test(why) ? ' There are only the names of the page and plain JavaScript.' : '';
  return `It stopped${error.line ? ` in line ${error.line.toString()}` : ''}: ${why}${hint && !/[.!?]$/u.test(why) ? '.' : ''}${hint}${seen}`;
}

// The key goes to the one who looks, never to the box; the writer's command brings its own.
const forLooker = args.looker ? takeSecrets() : {};
const { port, close } = await openBox();
let boxIsFree: Promise<unknown> = Promise.resolve();
/** One box: programs of wishes that run side by side wait for each other. */
const inBox = <T,>(work: () => Promise<T>): Promise<T> => { const mine = boxIsFree.then(work); boxIsFree = mine.catch(() => undefined); return mine; };

/** Without an answer it either stopped (`failed`) or only looked. */
async function inOurBox(given: string, program: string, opened: Set<string>, row: Row): Promise<{ failed: ProgramBoxError | null; ran: ProgramBoxOutcome | null }> {
  // Every program stays beside its result: a miss can only be understood with it.
  mkdirSync(join(out, 'programs', row.id), { recursive: true });
  writeFileSync(join(out, 'programs', row.id, `${row.tries.toString()}.js`), program);
  return inBox(async () => {
    const from = Date.now();
    try { return { failed: null, ran: await runProgramInBox(port, { folder: { files: filesIn(given), open: null }, program, readFile: (name) => { opened.add(name); return Promise.resolve(readGiven(given, name)); }, readFacts: (name) => factsOf(given, name) }) }; }
    catch (error) { if (!(error instanceof ProgramBoxError)) throw error; return { failed: error, ran: null }; }
    finally { row.boxMs += Date.now() - from; }
  });
}

async function judge(home: string, left: string): Promise<'RIGHT' | 'WRONG'> {
  const { stdout } = await promisify(execFile)('python3', [join(wishes, '../lib/judge.py'), home, left], { env: { ...process.env, WISH_TREE: TREE } });
  return stdout.trim().endsWith('RIGHT') ? 'RIGHT' : 'WRONG';
}

async function runWish(id: string, number: number, desk: string): Promise<Row> {
  const home = join(wishes, id), given = join(home, 'in'), wish = JSON.parse(readFileSync(join(home, 'wish.json'), 'utf8')) as { words: string; reply: string };
  const glance = await glanceAt(given), earlier: EarlierTry[] = [], row: Row = { id, number, verdict: 'WRONG', did: 'nothing', tries: 0, wentBack: [], check: 'none', first: 'WRONG', trouble: null, tokensIn: 0, tokensOut: 0, isEstimate: false, writerMs: 0, boxMs: 0 };
  /** What came to an answer, by the number of its program. The last one counts, or the one its writer keeps. */
  const answered = new Map<number, ProgramBoxOutcome>(), opened = new Set<string>();
  let outcome: ProgramBoxOutcome | null = null, left = PROGRAMS, asked = 0;
  while (left > 0 || (answered.size > 1 && answered.has(earlier.length))) {
    try {
      asked += 1;
      const written = await askWriter(writer, join(desk, number.toString(), `try-${asked.toString()}`), promptFor(page, wish, glance, earlier, left, [...answered.keys()]), picturesFor(glance, earlier), Number(args['writer-seconds']));
      row.tokensIn += written.tokensIn; row.tokensOut += written.tokensOut; row.writerMs += written.ms; row.isEstimate ||= written.isEstimate;
      if (answered.size && row.check === 'none') row.check = written.keeps === null ? 'again, in vain' : 'kept';
      if (answered.size && written.keeps !== null) outcome = answered.get(written.keeps) ?? outcome;
      if ((answered.size && written.keeps !== null) || left === 0) break;
      row.tries += 1; left -= 1;
      const { failed, ran } = await inOurBox(given, written.program, opened, row);
      if (ran?.answer) {
        if (answered.size) row.check = 'again'; else left = AGAIN;
        outcome = ran;
        answered.set(earlier.length + 1, ran);
      }
      const { picture, words } = failed ? { picture: null, words: happenedIn(failed, failed.printed) } : await whatCameOut(given, ran!);
      earlier.push({ program: written.program, happened: words, picture });
      if (!ran?.answer) row.wentBack.push(words.slice(0, 300));
    } catch (error) { row.trouble = error instanceof Error ? error.message : String(error); break; }
  }
  // Its writer looked at the only result, would not keep it, and made no better one: the person is told nothing was made.
  if (row.check === 'again, in vain') outcome = null;
  const unlooked = outcome;
  let rests: unknown = null;
  if (args.looker && !row.trouble && outcome?.answer?.did === 'done') {
    try {
      const seen = await secondLook({ wish: wish.words, given, asker: args.looker, env: forLooker, desk: join(out, 'looks', id), first: outcome, opened, anew: async (doubt, picture) => {
        earlier.push({ ...earlier.pop()!, happened: doubt, picture });
        const written = await askWriter(writer, join(desk, number.toString(), 'try-after-look'), promptFor(page, wish, glance, earlier, 1, []), picturesFor(glance, earlier), Number(args['writer-seconds']));
        row.tokensIn += written.tokensIn; row.tokensOut += written.tokensOut; row.writerMs += written.ms; row.tries += 1;
        return (await inOurBox(given, written.program, opened, row)).ran;
      } });
      outcome = seen.outcome; rests = seen.rests; row.look = seen.look; row.lookUsd = seen.usd;
    } catch (error) { row.trouble = `The look stopped: ${error instanceof Error ? error.message : String(error)}`; }
  }
  const last = join(out, 'left', id), before = join(out, 'first', id), first = answered.values().next().value ?? null;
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
  const all = readdirSync(wishes).filter((id) => isFolder(join(wishes, id)) && existsSync(join(wishes, id, 'wish.json')));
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
