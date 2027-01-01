/** What trials of the ladder came to, in one table: usable at each step, who went up rightly, what was wrong and went out as done, time and cost. The verdicts are the judges', never those of a model that took part. */
import { RUNGS, type LadderRecord, type Rung } from './ladder';

export type Verdict = 'right' | 'nearly' | 'wrong';
/** `arm`: the way it was run, such as `ladder` or `sonnet`. */
export interface TrialRun { readonly arm: string; readonly wish: string; readonly record: LadderRecord }
/** Under what name a verdict on one step's result stands. */
export const verdictKey = ({ arm, wish }: TrialRun, step: string): string => `${arm}/${wish}/${step}`;

const median = (all: readonly number[]): number => { const sorted = [...all].sort((a, b) => a - b), at = sorted.length >> 1; return sorted.length ? (sorted.length % 2 ? sorted[at]! : (sorted[at - 1]! + sorted[at]!) / 2) : 0; };
const round = (value: number): string => (Math.round(value * 100) / 100).toString(), share = (some: number, all: number): string => (all ? `${some} of ${all}` : '-');

/** `null`: a step made something that nobody has judged. A step that made nothing is wrong without a judge. */
export function trialSums(runs: readonly TrialRun[], verdicts: Readonly<Record<string, Verdict>>) {
  const steps = runs.flatMap((run) => run.record.steps.map((step) => ({ run, step, verdict: step.files.length ? verdicts[verdictKey(run, step.folder)] ?? null : 'wrong' as const })));
  const isUsable = (verdict: Verdict | null): boolean => verdict === 'right' || verdict === 'nearly', ends = runs.map((run) => ({ run, last: steps.find((one) => one.run === run && one.step.files.length > 0 && one.step.folder === run.record.steps.findLast(({ files }) => files.length)?.folder) }));
  const up = steps.filter(({ step }) => step.up), silent = ends.filter(({ last, run }) => run.record.end === 'done' && last?.verdict === 'wrong');
  return {
    runs: runs.length, usable: ends.filter(({ last }) => last && isUsable(last.verdict)).length,
    at: Object.fromEntries(RUNGS.map((model) => { const mine = steps.filter(({ step }) => step.model === model); return [model, { steps: mine.length, usable: mine.filter(({ verdict }) => isUsable(verdict)).length, ended: mine.filter(({ step }) => !step.up).length, silent: silent.filter(({ last }) => last!.step.model === model).length, seconds: median(mine.map(({ step }) => step.seconds)), cents: mine.reduce((sum, { step }) => sum + step.cents.writer + step.cents.looks, 0), planCents: mine.reduce((sum, { step }) => sum + step.planCents, 0) }]; })) as Readonly<Record<Rung, { readonly steps: number; readonly usable: number; readonly ended: number; readonly silent: number; readonly seconds: number; readonly cents: number; readonly planCents: number }>>,
    up: { all: up.length, rightly: up.filter(({ verdict }) => verdict === 'wrong').length, wrongly: up.filter(({ verdict }) => isUsable(verdict)).length, why: up.flatMap(({ step }) => step.up!.why).reduce<Record<string, number>>((sum, why) => ({ ...sum, [why]: (sum[why] ?? 0) + 1 }), {}) },
    done: runs.filter(({ record }) => record.end === 'done').length, silent: silent.length,
    seconds: { median: median(runs.map(({ record }) => record.seconds)), most: Math.max(0, ...runs.map(({ record }) => record.seconds)) },
    cents: runs.reduce((sum, { record }) => sum + record.cents, 0), planCents: runs.reduce((sum, { record }) => sum + record.planCents, 0),
    lost: runs.filter(({ record }) => record.lost).length,
    unjudged: steps.filter(({ verdict }) => verdict === null).map(({ run, step }) => ({ key: verdictKey(run, step.folder), files: step.files })),
  };
}

export function trialTable(runs: readonly TrialRun[], verdicts: Readonly<Record<string, Verdict>>): string {
  const arms = [...new Set(runs.map(({ arm }) => arm))].map((arm) => ({ arm, sum: trialSums(runs.filter((run) => run.arm === arm), verdicts) })), row = (...cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  const missing = arms.reduce((all, { sum }) => all + sum.unjudged.length, 0);
  return [
    ...(missing ? [`NOT JUDGED YET: ${missing} results. They count as neither usable nor wrong, so the numbers below are too low.`, ''] : []),
    row('way', 'wishes', 'usable at the end', 'went up', 'rightly', 'wrongly', 'why', 'out as done', 'of these wrong', 'seconds (median / most)', 'cents', 'plan, as if by key (cents)', 'a way was gone'), row(...Array<string>(13).fill('---')),
    ...arms.map(({ arm, sum }) => row(arm, `${sum.runs}`, share(sum.usable, sum.runs), `${sum.up.all}`, `${sum.up.rightly}`, `${sum.up.wrongly}`, Object.entries(sum.up.why).map(([why, many]) => `${why} ${many}`).join(', ') || '-', `${sum.done}`, `${sum.silent}`, `${round(sum.seconds.median)} / ${round(sum.seconds.most)}`, round(sum.cents), round(sum.planCents), `${sum.lost}`)),
    '', row('way', 'step', 'came to it', 'usable there', 'ended there', 'wrong and out as done', 'seconds (median)', 'cents', 'plan, as if by key (cents)'), row(...Array<string>(9).fill('---')),
    ...arms.flatMap(({ arm, sum }) => RUNGS.filter((model) => sum.at[model].steps).map((model) => { const at = sum.at[model]; return row(arm, model, `${at.steps}`, share(at.usable, at.steps), `${at.ended}`, `${at.silent}`, round(at.seconds), round(at.cents), round(at.planCents)); })),
  ].join('\n');
}
