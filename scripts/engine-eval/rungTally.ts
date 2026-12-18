/**
 * Rung tally over saved live receipts: per repair rung kind, how often it was applied, superseded or refused, and the
 * critic seconds spent reviewing rungs that were then rolled back.
 *
 * Reads, read-only and JSON only, every task directory under each root that holds `timeline.json` and
 * `runs/<run>/programs/<n>.json` (the highest `<n>` is the run's final program and its `attempts`). Never opens images.
 * Refuses any path naming a held-out or holdout set.
 *
 *   npx vite-node scripts/engine-eval/rungTally.ts -- [--root <dir> ...] [--json <out.json>]
 *
 * Default roots: the live0430 and engspeed1 receipt folders under ~/.gimpshop-tools/paid-receipts.
 *
 * Critic seconds per rung are an ordered-tail assignment: a rung went to the critic when it was applied or rolled back
 * with the reviewed-draft reason (other rollbacks are measured without a review), and the last K critic turns of the
 * timeline are matched, in order, to those K reviewed rungs. Earlier critic turns reviewed the first draft.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { isEntryModule } from '../lib/isEntryModule';

export const REVIEWED_ROLLBACK_REASON = 'The repair did not improve the reviewed draft.';

export interface RungAttempt {
  readonly rung: string;
  readonly outcome: string;
  readonly reason?: string;
}
export interface CriticTurn {
  readonly startMs: number;
  readonly seconds: number;
}
export interface TaskTally {
  readonly path: string;
  readonly attempts: readonly RungAttempt[];
  readonly criticTurns: readonly CriticTurn[];
  /** Critic seconds assigned to each attempt (same order as `attempts`), 0 when it was not reviewed or unmatched. */
  readonly criticSecondsByAttempt: readonly number[];
}
export interface RungRow {
  readonly rung: string;
  applied: number;
  superseded: number;
  refused: number;
  other: number;
  supersededReviewed: number;
  criticSecondsOnSuperseded: number;
}
export interface Tally {
  readonly tasks: number;
  readonly tasksWithSupersededReview: number;
  readonly criticSecondsTotal: number;
  readonly criticSecondsOnSuperseded: number;
  readonly rows: readonly RungRow[];
}

export function refuseHeldOut(path: string): string {
  if (/held-?out|hold-?out/iu.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(refuseHeldOut(path), 'utf8')) as unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A rung went to the critic when it was applied, or rolled back because the review found no improvement. */
export function wasReviewed(attempt: RungAttempt): boolean {
  if (attempt.rung === 'cannot-meet') return false;
  return attempt.outcome === 'applied' || (attempt.outcome === 'superseded' && attempt.reason === REVIEWED_ROLLBACK_REASON);
}

export function criticTurnsFromTimeline(timeline: unknown): CriticTurn[] {
  const events = isObject(timeline) && Array.isArray(timeline.events) ? timeline.events : [];
  return events
    .filter((event): event is Record<string, unknown> => isObject(event) && event.kind === 'model-turn' && event.role === 'critic'
      && typeof event.startMs === 'number' && typeof event.endMs === 'number')
    .map(event => ({ startMs: event.startMs as number, seconds: ((event.endMs as number) - (event.startMs as number)) / 1000 }))
    .sort((a, b) => a.startMs - b.startMs);
}

export function attemptsFromProgram(program: unknown): RungAttempt[] {
  const attempts = isObject(program) && Array.isArray(program.attempts) ? program.attempts : [];
  return attempts.filter(isObject).filter(item => typeof item.rung === 'string' && typeof item.outcome === 'string')
    .map(item => ({ rung: item.rung as string, outcome: item.outcome as string, ...(typeof item.reason === 'string' ? { reason: item.reason } : {}) }));
}

/** Ordered-tail assignment of critic turns to reviewed rungs (see the file comment). */
export function assignCriticSeconds(attempts: readonly RungAttempt[], turns: readonly CriticTurn[]): number[] {
  const reviewed = attempts.map((attempt, index) => (wasReviewed(attempt) ? index : -1)).filter(index => index >= 0);
  const seconds = attempts.map(() => 0);
  if (reviewed.length === 0 || reviewed.length > turns.length) return seconds;
  const tail = turns.slice(turns.length - reviewed.length);
  reviewed.forEach((attemptIndex, k) => { seconds[attemptIndex] = tail[k]!.seconds; });
  return seconds;
}

/** The final program of each run under `<task>/runs/`: the highest-numbered `programs/<n>.json`. */
function finalPrograms(taskDir: string): string[] {
  const runs = join(taskDir, 'runs');
  if (!existsSync(runs)) return [];
  const found: string[] = [];
  for (const run of readdirSync(runs)) {
    const programs = join(runs, run, 'programs');
    if (!existsSync(programs) || !statSync(programs).isDirectory()) continue;
    const numbered = readdirSync(programs).map(name => /^(\d+)\.json$/u.exec(name)).filter(match => match !== null)
      .map(match => Number(match[1])).sort((a, b) => b - a);
    if (numbered.length) found.push(join(programs, `${String(numbered[0])}.json`));
  }
  return found;
}

export function readTask(taskDir: string): TaskTally | null {
  refuseHeldOut(taskDir);
  const timelinePath = join(taskDir, 'timeline.json');
  const programs = finalPrograms(taskDir);
  if (!existsSync(timelinePath) || programs.length !== 1) return null;
  const attempts = attemptsFromProgram(readJson(programs[0]!));
  const criticTurns = criticTurnsFromTimeline(readJson(timelinePath));
  return { path: taskDir, attempts, criticTurns, criticSecondsByAttempt: assignCriticSeconds(attempts, criticTurns) };
}

/** Task directories under `root` (depth-limited walk; holdout paths refused, never entered). */
export function taskDirs(root: string, depth = 4): string[] {
  refuseHeldOut(root);
  if (!existsSync(root) || !statSync(root).isDirectory()) return [];
  if (existsSync(join(root, 'timeline.json')) && existsSync(join(root, 'runs'))) return [root];
  if (depth === 0) return [];
  const found: string[] = [];
  for (const name of readdirSync(root).sort()) {
    if (/held-?out|hold-?out/iu.test(name)) continue;
    const child = join(root, name);
    if (statSync(child).isDirectory()) found.push(...taskDirs(child, depth - 1));
  }
  return found;
}

export function tally(tasks: readonly TaskTally[]): Tally {
  const rows = new Map<string, RungRow>();
  let criticSecondsTotal = 0, criticSecondsOnSuperseded = 0, tasksWithSupersededReview = 0;
  for (const task of tasks) {
    criticSecondsTotal += task.criticTurns.reduce((sum, turn) => sum + turn.seconds, 0);
    let any = false;
    task.attempts.forEach((attempt, index) => {
      const row = rows.get(attempt.rung) ?? { rung: attempt.rung, applied: 0, superseded: 0, refused: 0, other: 0, supersededReviewed: 0, criticSecondsOnSuperseded: 0 };
      rows.set(attempt.rung, row);
      if (attempt.outcome === 'applied') row.applied++;
      else if (attempt.outcome === 'superseded') row.superseded++;
      else if (attempt.outcome === 'refused') row.refused++;
      else row.other++;
      if (attempt.outcome === 'superseded' && wasReviewed(attempt)) {
        any = true;
        row.supersededReviewed++;
        const seconds = task.criticSecondsByAttempt[index] ?? 0;
        row.criticSecondsOnSuperseded += seconds;
        criticSecondsOnSuperseded += seconds;
      }
    });
    if (any) tasksWithSupersededReview++;
  }
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    tasks: tasks.length, tasksWithSupersededReview,
    criticSecondsTotal: round(criticSecondsTotal), criticSecondsOnSuperseded: round(criticSecondsOnSuperseded),
    rows: [...rows.values()].map(row => ({ ...row, criticSecondsOnSuperseded: round(row.criticSecondsOnSuperseded) }))
      .sort((a, b) => b.criticSecondsOnSuperseded - a.criticSecondsOnSuperseded || a.rung.localeCompare(b.rung)),
  };
}

export function formatTally(result: Tally): string {
  const lines = [
    `tasks ${String(result.tasks)}, with a reviewed-then-superseded rung ${String(result.tasksWithSupersededReview)}, critic s ${String(result.criticSecondsTotal)}, on superseded rungs ${String(result.criticSecondsOnSuperseded)}`,
    '| rung | applied | superseded | refused | other | superseded after review | critic s on superseded |',
    '|---|---|---|---|---|---|---|',
    ...result.rows.map(row => `| ${row.rung} | ${String(row.applied)} | ${String(row.superseded)} | ${String(row.refused)} | ${String(row.other)} | ${String(row.supersededReviewed)} | ${String(row.criticSecondsOnSuperseded)} |`),
  ];
  return lines.join('\n') + '\n';
}

export const DEFAULT_ROOTS = [
  join(homedir(), '.gimpshop-tools', 'paid-receipts', 'live0430', 'out'),
  join(homedir(), '.gimpshop-tools', 'paid-receipts', 'engspeed1', 'runs'),
];

export function main(argv: readonly string[]): string {
  const args = argv.filter(arg => arg !== '--');
  const roots: string[] = [];
  let jsonOut = null as string | null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root') roots.push(args[++i] ?? '');
    else if (args[i] === '--json') jsonOut = args[++i] ?? null;
    else throw new Error(`Unknown argument ${String(args[i])}`);
  }
  const tasks = (roots.length ? roots : DEFAULT_ROOTS).flatMap(root => taskDirs(root)).map(readTask)
    .filter((task): task is TaskTally => task !== null);
  const result = tally(tasks);
  if (jsonOut) writeFileSync(refuseHeldOut(jsonOut), JSON.stringify({
    ...result,
    // A separate key: `tasks` is the count above, and the receipts list must not overwrite it.
    taskReceipts: tasks.map(task => ({ path: relative(homedir(), task.path), attempts: task.attempts, criticSecondsByAttempt: task.criticSecondsByAttempt })),
  }, null, 2) + '\n');
  return formatTally(result);
}

if (isEntryModule(import.meta.url)) process.stdout.write(main(process.argv.slice(2)));
