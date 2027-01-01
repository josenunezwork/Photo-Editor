/** What trials of the ladder came to, in one table: usable at each step, who went up rightly, what was wrong and went out as done, time and cost. The verdicts are the judges', never those of a model that took part. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isRecord } from './frames';
import { RUNGS, type LadderRecord, type Rung } from './ladder';

export type Verdict = 'right' | 'nearly' | 'wrong';
/** `arm`: the way it was run, such as `ladder` or `sonnet`. */
export interface TrialRun { readonly arm: string; readonly wish: string; readonly record: LadderRecord }
/** Under what name a verdict on one step's result stands. */
export const verdictKey = ({ arm, wish }: TrialRun, step: string): string => `${arm}/${wish}/${step}`;

const median = (all: readonly number[]): number => { const sorted = [...all].sort((a, b) => a - b), at = sorted.length >> 1; return sorted.length ? (sorted.length % 2 ? sorted[at]! : (sorted[at - 1]! + sorted[at]!) / 2) : 0; };
const round = (value: number): string => (Math.round(value * 100) / 100).toString(), share = (some: number, all: number): string => (all ? `${some} of ${all}` : '-');

/** From the folder that `ladderTrial.ts run` filled. `missing`: no record. `broken`: one that cannot be read; it stops nothing and is named. */
export function readTrials(folder: string, ofRun: string): { readonly runs: readonly TrialRun[]; readonly missing: readonly string[]; readonly broken: readonly string[] } {
  const inside = (at: string): string[] => readdirSync(at, { withFileTypes: true }).filter((one) => one.isDirectory()).map(({ name }) => name).sort(), runs: TrialRun[] = [], missing: string[] = [], broken: string[] = [];
  for (const arm of inside(folder)) for (const wish of inside(join(folder, arm))) {
    const path = join(folder, arm, wish, ofRun);
    if (!existsSync(path)) { missing.push(`${arm}/${wish}`); continue; }
    let record: unknown = null;
    try { record = JSON.parse(readFileSync(path, 'utf8')); } catch { /* Named below. */ }
    if (isRecord(record) && record.is === 'creative-gates-ladder' && Array.isArray(record.steps)) runs.push({ arm, wish, record: record as unknown as LadderRecord }); else broken.push(path);
  }
  return { runs, missing, broken };
}
const VERDICTS: readonly string[] = ['right', 'nearly', 'wrong'] satisfies Verdict[];
const readVerdict = (said: unknown): Verdict | 'unknown' | null => { if (said === undefined) return null; const word = typeof said === 'string' ? said.trim().toLowerCase() : ''; return VERDICTS.includes(word) ? word as Verdict : 'unknown'; };

/** `null`: a step made something that nobody has judged. `unknown`: the word is none of the three. A step that made nothing is wrong without a judge. */
export function trialSums(runs: readonly TrialRun[], verdicts: Readonly<Record<string, unknown>>) {
  const steps = runs.flatMap((run) => run.record.steps.map((step) => ({ run, step, verdict: step.files.length ? readVerdict(verdicts[verdictKey(run, step.folder)]) : 'wrong' as const })));
  const isUsable = (verdict: Verdict | 'unknown' | null): boolean => verdict === 'right' || verdict === 'nearly';
  // What was handed over, and that only where the run came to its end: a picture that lies in a folder is no use to anybody.
  const ends = runs.map((run) => ({ run, last: run.record.end === null ? undefined : steps.find((one) => one.run === run && one.step.files.length > 0 && one.step.model === run.record.from) }));
  const up = steps.filter(({ step }) => step.up), silent = ends.filter(({ last, run }) => run.record.end === 'done' && last?.verdict === 'wrong');
  return {
    runs: runs.length, usable: ends.filter(({ last }) => last && isUsable(last.verdict)).length,
    at: Object.fromEntries(RUNGS.map((model) => { const mine = steps.filter(({ step }) => step.model === model); return [model, { steps: mine.length, usable: mine.filter(({ verdict }) => isUsable(verdict)).length, ended: mine.filter(({ step }) => !step.up).length, silent: silent.filter(({ last }) => last!.step.model === model).length, seconds: median(mine.map(({ step }) => step.seconds)), cents: mine.reduce((sum, { step }) => sum + step.cents.writer + step.cents.looks, 0), planCents: mine.reduce((sum, { step }) => sum + step.planCents, 0) }]; })) as Readonly<Record<Rung, { readonly steps: number; readonly usable: number; readonly ended: number; readonly silent: number; readonly seconds: number; readonly cents: number; readonly planCents: number }>>,
    up: { all: up.length, rightly: up.filter(({ verdict }) => verdict === 'wrong').length, wrongly: up.filter(({ verdict }) => isUsable(verdict)).length, why: up.flatMap(({ step }) => step.up!.why).reduce<Record<string, number>>((sum, why) => ({ ...sum, [why]: (sum[why] ?? 0) + 1 }), {}) },
    done: runs.filter(({ record }) => record.end === 'done').length, silent: silent.length,
    seconds: { median: median(runs.map(({ record }) => record.seconds)), most: Math.max(0, ...runs.map(({ record }) => record.seconds)) },
    cents: runs.reduce((sum, { record }) => sum + record.cents, 0), planCents: runs.reduce((sum, { record }) => sum + record.planCents, 0),
    chosen: runs.flatMap(({ record }) => (record.chosen ? [record.chosen.by] : [])).reduce<Record<string, number>>((sum, by) => ({ ...sum, [by]: (sum[by] ?? 0) + 1 }), {}),
    compared: runs.flatMap(({ record }) => record.chosen?.compared ?? []).reduce<Record<string, number>>((sum, { better }) => ({ ...sum, [better]: (sum[better] ?? 0) + 1 }), {}),
    lost: runs.filter(({ record }) => record.lost).length, brokeOff: runs.filter(({ record }) => record.end === null || record.steps.some(({ end }) => end === 'broke off')).length, asked: steps.filter(({ step }) => step.question).length,
    unknown: steps.filter(({ verdict }) => verdict === 'unknown').map(({ run, step }) => { const key = verdictKey(run, step.folder); return { key, said: JSON.stringify(verdicts[key]) }; }),
    unjudged: steps.filter(({ verdict }) => verdict === null).map(({ run, step }) => ({ key: verdictKey(run, step.folder), files: step.files })),
  };
}

const counted = (sums: Readonly<Record<string, number>>): string => Object.entries(sums).map(([one, many]) => `${one} ${many}`).join(', ') || '-';
export function trialTable(runs: readonly TrialRun[], verdicts: Readonly<Record<string, unknown>>): string {
  const arms = [...new Set(runs.map(({ arm }) => arm))].map((arm) => ({ arm, sum: trialSums(runs.filter((run) => run.arm === arm), verdicts) })), row = (...cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  const missing = arms.reduce((all, { sum }) => all + sum.unjudged.length, 0), unknown = arms.flatMap(({ sum }) => sum.unknown), held = new Set(runs.flatMap((run) => run.record.steps.map(({ folder }) => verdictKey(run, folder)))), astray = Object.keys(verdicts).filter((key) => !held.has(key));
  return [
    ...(missing ? [`NOT JUDGED YET: ${missing} results. They count as neither usable nor wrong, so the numbers below are too low.`, ''] : []),
    ...(unknown.length ? [`NOT UNDERSTOOD: ${unknown.length} verdicts, which count as neither usable nor wrong: ${unknown.map(({ key, said }) => `${key} is ${said}`).join(', ')}. It takes right, nearly or wrong.`, ''] : []),
    ...(astray.length ? [`OF NO RESULT HERE: ${astray.length} verdicts: ${astray.join(', ')}.`, ''] : []),
    row('way', 'wishes', 'usable at the end', 'went up', 'rightly', 'wrongly', 'why', 'out as done', 'of these wrong', 'seconds (median / most)', 'cents', 'plan, as if by key (cents)', 'a way was gone', 'broke off', 'asked the person', 'the result was chosen by', 'what the comparisons said'), row(...Array<string>(17).fill('---')),
    ...arms.map(({ arm, sum }) => row(arm, `${sum.runs}`, share(sum.usable, sum.runs), `${sum.up.all}`, `${sum.up.rightly}`, `${sum.up.wrongly}`, counted(sum.up.why), `${sum.done}`, `${sum.silent}`, `${round(sum.seconds.median)} / ${round(sum.seconds.most)}`, round(sum.cents), round(sum.planCents), `${sum.lost}`, `${sum.brokeOff}`, `${sum.asked}`, counted(sum.chosen), counted(sum.compared))),
    '', row('way', 'step', 'came to it', 'usable there', 'ended there', 'wrong and out as done', 'seconds (median)', 'cents', 'plan, as if by key (cents)'), row(...Array<string>(9).fill('---')),
    ...arms.flatMap(({ arm, sum }) => RUNGS.filter((model) => sum.at[model].steps).map((model) => { const at = sum.at[model]; return row(arm, model, `${at.steps}`, share(at.usable, at.steps), `${at.ended}`, `${at.silent}`, round(at.seconds), round(at.cents), round(at.planCents)); })),
  ].join('\n');
}
