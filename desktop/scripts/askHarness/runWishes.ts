/**
 * Measures a model on wishes: it is given the wish, a small picture or the short layer list, and the page of commands; its
 * program runs in the Mac app's program box; what went wrong goes back to it at most twice; the wish's own judge decides.
 *
 *   npx vite-node desktop/scripts/askHarness/runWishes.ts -- --wishes <folder of wishes> --writer '<command>' --out <folder>
 *     [--draw 12 --lot <word>]  that many wishes by lot, the same ones for the same word
 *     [--at-once 4] [--writer-seconds 300]
 *
 * Every wish is written down as soon as it is judged: the same command again goes on where a run was stopped, and pays for
 * no wish twice.
 *
 * The writer is any shell command: the task comes on its standard input, the picture's path in $ASK_PICTURE (empty when there
 * is none), and it prints a program, alone or as JSON with its own token count. It starts in a folder with a number for a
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

import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/generalImage/capability/programBox';
import { runProgramInBox } from '@/lib/automation/generalImage/capability/programBoxRun';

import { openBox } from './boxPort';
import { filesIn, glanceAt, isFolder, leaveFolder, readGiven } from './wishFolder';
import { askWriter, promptFor, type EarlierTry } from './writer';

const TREE = resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), KIT = join(TREE, 'desktop/src/codeBox/kit'), PROGRAMS = 3;
const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: {
  wishes: { type: 'string' }, writer: { type: 'string' }, out: { type: 'string' }, draw: { type: 'string' }, lot: { type: 'string', default: 'lot' }, 'at-once': { type: 'string', default: '1' }, 'writer-seconds': { type: 'string', default: '300' },
} });
if (!args.wishes || !args.writer || !args.out) throw new Error("Usage: runWishes.ts -- --wishes <folder> --writer '<command>' --out <folder>");
const wishes = resolve(args.wishes), out = resolve(args.out), writer = args.writer, sha = (...texts: (string | Uint8Array)[]): string => { const hash = createHash('sha256'); for (const text of texts) hash.update(text); return hash.digest('hex').slice(0, 10); };
mkdirSync(out, { recursive: true });

const page = readFileSync(join(KIT, 'PAGE.md'), 'utf8');
const versions = {
  page: sha(page), commands: sha(...readdirSync(KIT).filter((name) => /(?<!\.test)\.ts$/u.test(name)).sort().map((name) => readFileSync(join(KIT, name)))),
  commit: execFileSync('git', ['-C', TREE, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8' }).trim(),
};

/** The run's own diary: what was measured, then a line for each wish. */
const diary = join(out, 'rows.jsonl'), measured = JSON.stringify({ writer, wishes, lot: args.lot, page: versions.page, commands: versions.commands });
if (!existsSync(diary)) writeFileSync(diary, `${measured}\n`);
const [begunWith, ...judged] = readFileSync(diary, 'utf8').split('\n').filter(Boolean);
if (begunWith !== measured) throw new Error(`${out} holds a run with another writer, page, kit or lot. Give a new folder.`);

interface Row {
  id: string; number: number; verdict: 'RIGHT' | 'WRONG'; did: string; tries: number; /** Of the tries before the last: what went back to the writer. */ wentBack: string[];
  trouble: string | null; tokensIn: number; tokensOut: number; isEstimate: boolean; writerMs: number; boxMs: number;
}

/** What a failure or a look says to the writer: the kit's own sentence and what the program printed. Who may read it: docs/adr/draft-askharness.md. */
function happenedIn(error: ProgramBoxError | null, printed: string): string {
  const seen = printed ? ` It printed:\n${printed}` : ' It printed nothing.';
  if (!error) return `It ended without \`answer\`.${seen}`;
  const why = { time: 'It took too long and was stopped.', memory: 'It took too much memory and was stopped.', result: `Its result was refused: ${error.detail}.`, input: 'A file is too large for the box.' }[error.code as 'time'] ?? error.detail;
  return `It stopped${error.line ? ` in line ${error.line.toString()}` : ''}: ${why}${seen}`;
}

const { port, close } = await openBox();
let boxIsFree: Promise<unknown> = Promise.resolve();
/** One box: programs of wishes that run side by side wait for each other. */
const inBox = <T,>(work: () => Promise<T>): Promise<T> => { const mine = boxIsFree.then(work); boxIsFree = mine.catch(() => undefined); return mine; };

async function runWish(id: string, number: number, desk: string): Promise<Row> {
  const home = join(wishes, id), given = join(home, 'in'), wish = JSON.parse(readFileSync(join(home, 'wish.json'), 'utf8')) as { words: string; reply: string };
  const glance = await glanceAt(given), earlier: EarlierTry[] = [], row: Row = { id, number, verdict: 'WRONG', did: 'nothing', tries: 0, wentBack: [], trouble: null, tokensIn: 0, tokensOut: 0, isEstimate: false, writerMs: 0, boxMs: 0 };
  let outcome: ProgramBoxOutcome | null = null;
  while (!outcome?.answer && row.tries < PROGRAMS) {
    row.tries += 1;
    try {
      const written = await askWriter(writer, join(desk, number.toString(), `try-${row.tries.toString()}`), promptFor(page, wish, glance, earlier, PROGRAMS - row.tries + 1), glance, Number(args['writer-seconds']));
      row.tokensIn += written.tokensIn; row.tokensOut += written.tokensOut; row.writerMs += written.ms; row.isEstimate ||= written.isEstimate;
      const { failed, ran } = await inBox(async () => {
        const from = Date.now();
        try { return { failed: null, ran: await runProgramInBox(port, { folder: { files: filesIn(given), open: null }, program: written.program, readFile: (name) => Promise.resolve(readGiven(given, name)) }) }; }
        catch (error) { if (!(error instanceof ProgramBoxError)) throw error; return { failed: error, ran: null }; }
        finally { row.boxMs += Date.now() - from; }
      });
      outcome = ran;
      if (ran?.answer) break;
      const happened = happenedIn(failed, failed?.printed ?? ran?.printed ?? '');
      earlier.push({ program: written.program, happened });
      row.wentBack.push(happened.slice(0, 300));
    } catch (error) { row.trouble = error instanceof Error ? error.message : String(error); break; }
  }
  const left = join(out, 'left', id);
  // Only a run that was stopped between here and its line in the diary leaves one.
  rmSync(left, { recursive: true, force: true });
  await leaveFolder(given, left, outcome?.answer ? outcome : null);
  row.did = outcome?.answer?.did ?? 'nothing';
  try {
    const { stdout } = await promisify(execFile)('python3', [join(wishes, '../lib/judge.py'), home, left], { env: { ...process.env, WISH_TREE: TREE } });
    row.verdict = stdout.trim().endsWith('RIGHT') ? 'RIGHT' : 'WRONG';
  } catch (error) { row.trouble = `The judge stopped: ${error instanceof Error ? error.message.slice(-300) : ''}`; }
  // A writer that did not answer is no verdict on the model: the next run asks again.
  if (!row.trouble) appendFileSync(diary, `${JSON.stringify(row)}\n`);
  console.log(`${row.verdict}  ${id}  ${row.did}, ${row.tries.toString()} ${row.tries === 1 ? 'program' : 'programs'}, ${row.tokensIn.toString()} in, ${row.tokensOut.toString()} out${row.isEstimate ? ' (estimated)' : ''}, box ${row.boxMs.toString()} ms${row.trouble ? `, ${row.trouble}` : ''}`);
  return row;
}

try {
  const all = readdirSync(wishes).filter((id) => isFolder(join(wishes, id)) && existsSync(join(wishes, id, 'wish.json')));
  // The order is by lot, so that a number says nothing about the wish.
  const drawn = all.map((id) => ({ id, by: sha(args.lot, id) })).sort((a, b) => (a.by < b.by ? -1 : 1)).slice(0, args.draw ? Number(args.draw) : all.length);
  const desk = mkdtempSync(join(tmpdir(), 'ask-writer-')), rows: Row[] = judged.map((line) => JSON.parse(line) as Row).filter(({ id }) => drawn.some((one) => one.id === id)), next = [...drawn.entries()].filter(([, { id }]) => !rows.some((row) => row.id === id));
  console.log(`${drawn.length.toString()} wishes, ${rows.length.toString()} of them judged before, page ${versions.page}, commands ${versions.commands}, writer's folders in ${desk}`);
  await Promise.all(Array.from({ length: Math.max(1, Number(args['at-once'])) }, async () => { for (let one = next.shift(); one; one = next.shift()) rows.push(await runWish(one[1].id, one[0] + 1, desk)); }));
  rows.sort((a, b) => a.number - b.number);
  const right = rows.filter(({ verdict }) => verdict === 'RIGHT'), sum = (key: 'tokensIn' | 'tokensOut'): number => rows.reduce((total, row) => total + row[key], 0);
  const summary = {
    writer, ...versions, wishes: rows.length, right: right.length, withTrouble: rows.filter(({ trouble }) => trouble).length, rightAtFirstTry: right.filter(({ tries }) => tries === 1).length, tokensIn: sum('tokensIn'), tokensOut: sum('tokensOut'),
    tokensForEachRight: right.length ? Math.round((sum('tokensIn') + sum('tokensOut')) / right.length) : null, tokensAreEstimated: rows.some(({ isEstimate }) => isEstimate),
  };
  writeFileSync(join(out, 'results.json'), JSON.stringify({ ...summary, rows }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
} finally { close(); }
