/**
 * Trials of the ladder, for whoever measures it:
 *
 *   npx vite-node desktop/scripts/pydesk/ladderTrial.ts run <jobs.json> <folder> <name of the way> <at once> -- --ladder --relay http://127.0.0.1:8080 --yes --most 0.05
 *   npx vite-node desktop/scripts/pydesk/ladderTrial.ts table <folder> [verdicts.json]
 *
 * A job is {"id": "…", "in": "photo or folder", "words": "the wish"}. `run` starts nothing that has a folder already. `table` names each result that has no verdict yet;
 * a verdict file is {"way/job/step": "right" | "nearly" | "wrong"}. To compare with a start on Sonnet, run the same jobs under another name with --start sonnet.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { LadderRecord } from './ladder';
import { trialSums, trialTable, type TrialRun, type Verdict } from './ladderTable';

interface Job { readonly id: string; readonly in: string; readonly words: string }
const START = resolve(import.meta.dirname, '../ask/start.mjs'), OF_RUN = join('out', '.ask', 'python', 'ladder.json');
const jsonAt = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const carried = ({ id, in: given, words }: Job, at: string, flags: readonly string[]): Promise<void> => new Promise((done) => {
  const from = Date.now(), log = createWriteStream(join(at, 'log.txt')), child = spawn(process.execPath, [START, 'python', '--in', resolve(given), '--out', join(at, 'out'), '--say', words, ...flags], { cwd: resolve(import.meta.dirname, '../../..'), stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  child.once('error', (error) => { console.log(`${id}: ${error.message}`); });
  child.once('close', (code) => { log.end(); console.log(`${id}: ended with ${code ?? 'a signal'} after ${Math.round((Date.now() - from) / 1000)} s`); done(); });
});

async function run([jobs = '', folder = '', way = '', atOnce = '1', ...rest]: readonly string[]): Promise<void> {
  const flags = rest[0] === '--' ? rest.slice(1) : rest, waiting = (jsonAt(jobs) as readonly Job[]).filter(({ id }) => !existsSync(join(folder, way, id)));
  if (!way || !(Number(atOnce) >= 1)) throw new Error('It goes like this: run <jobs.json> <folder> <name of the way> <at once> -- <flags>');
  await Promise.all(Array.from({ length: Number(atOnce) }, async () => { for (let job = waiting.shift(); job; job = waiting.shift()) { const at = resolve(folder, way, job.id); mkdirSync(at, { recursive: true }); await carried(job, at, flags); } }));
}
function table([folder = '', verdicts]: readonly string[]): void {
  const inside = (at: string): string[] => readdirSync(at, { withFileTypes: true }).filter((one) => one.isDirectory()).map(({ name }) => name).sort(), missing: string[] = [];
  const runs = inside(folder).flatMap((arm) => inside(join(folder, arm)).flatMap((wish): TrialRun[] => { const path = join(folder, arm, wish, OF_RUN); if (existsSync(path)) return [{ arm, wish, record: jsonAt(path) as LadderRecord }]; missing.push(`${arm}/${wish}`); return []; }));
  const judged = verdicts ? jsonAt(verdicts) as Record<string, Verdict> : {};
  console.log(trialTable(runs, judged));
  if (missing.length) console.log(`\nWithout a record, and in no number above: ${missing.join(', ')}`);
  for (const { files, key } of trialSums(runs, judged).unjudged) { const [arm, wish] = key.split('/') as [string, string]; console.log(`${key}: ${files.map((file) => join(folder, arm, wish, 'out/.ask/python', file)).join(', ')}`); }
}

const [does, ...given] = process.argv.slice(2).filter((one, n) => !(n === 0 && one === '--'));
if (does === 'run') await run(given);
else if (does === 'table') table(given);
else throw new Error('run or table: see the head of this file.');
