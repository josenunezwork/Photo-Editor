import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isRecord } from '@/lib/guards';
import type { EvalMeasure } from './measures';
import type { EvalReportTrial } from './report';
import { evalTaskSplit, isFreshHoldout, isRetiredHoldout } from './taskSets';
import { nearMissPath, resolveEvalPhotoPath } from './tasks';
import type { EvalTaskDefinition, EvalTaskRunRecord, EvalTaskSplit } from './types';

type Family = EvalTaskDefinition['category'];
export type ScoreCohort = EvalTaskSplit | 'dev-retired-holdout' | 'heldout-fresh';
const COHORT_ORDER: readonly ScoreCohort[] = ['dev', 'dev-retired-holdout', 'heldout', 'heldout-fresh'];

export function evalScoreMeasures(
  task: EvalTaskDefinition, source: { readonly width: number; readonly height: number },
): readonly EvalMeasure[] {
  if (task.measures) return task.measures;
  const size = task.category === 'upscale' ? { width: 1000, height: 1000 } : source;
  return [
    { id: 'size', kind: 'size', width: size.width, height: size.height, full: 0, zero: 1 },
    ...(task.evaluationTargetBoxes || task.approvedArea !== 'engine-finds-it'
      ? [{ id: 'outside', kind: 'outside', full: 0.1, zero: 5 } as const] : []),
  ];
}

interface MetricTotal {
  readonly checks: number;
  readonly observed: number;
  readonly mean: number;
}

export interface FamilyScore {
  readonly cohort: ScoreCohort;
  readonly family: Family;
  readonly trials: number;
  readonly recorded: number;
  readonly judged: number;
  readonly passes: number;
  readonly meanRubric: number;
  readonly measured: Readonly<Record<string, MetricTotal>>;
  readonly drafts: number;
  readonly medianDraftMs: number | null;
  readonly accountedMicros: number;
}

export interface EvalScore {
  readonly version: 1;
  readonly revision: string;
  readonly protocol: string;
  readonly cohortDigest: string;
  readonly families: readonly FamilyScore[];
}

type ScoreTrial = Pick<EvalReportTrial, 'item'> & {
  readonly record: Pick<EvalTaskRunRecord, 'judge' | 'measures' | 'modelRefusal' | 'firstDraftMs' | 'settledImageMicros' | 'heldImageMicros'> | null;
};

export const MAX_SCORE_REFUSAL_PERCENT = 5;

export function scoreRefusalSummary(trials: readonly { readonly record: Pick<EvalTaskRunRecord, 'modelRefusal'> | null }[]) {
  const count = trials.filter(({ record }) => record?.modelRefusal).length;
  return { count, planned: trials.length, invalid: count * 100 > trials.length * MAX_SCORE_REFUSAL_PERCENT };
}

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const key = (row: FamilyScore) => `${row.cohort}/${row.family}`;

function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2;
}

export function summarizeFamilyScores(trials: readonly ScoreTrial[]): readonly FamilyScore[] {
  const groups = new Map<string, { cohort: ScoreCohort; family: Family; trials: ScoreTrial[] }>();
  for (const trial of trials) {
    const { task } = trial.item;
    const cohorts: ScoreCohort[] = [evalTaskSplit(task)];
    if (isRetiredHoldout(task)) cohorts.push('dev-retired-holdout');
    if (isFreshHoldout(task)) cohorts.push('heldout-fresh');
    for (const cohort of cohorts) {
      const id = `${cohort}/${task.category}`;
      const group = groups.get(id) ?? { cohort, family: task.category, trials: [] };
      group.trials.push(trial);
      groups.set(id, group);
    }
  }
  return [...groups.values()].map(({ cohort, family, trials: rows }) => {
    const byTaskRepeat = new Map<string, ScoreTrial[]>();
    const measurements = new Map<string, { observed: number; scores: number[] }>();
    for (const row of rows) {
      const { item, record } = row;
      const taskRepeat = `${item.task.id}/${item.runTag ?? ''}`;
      const members = byTaskRepeat.get(taskRepeat) ?? [];
      members.push(row);
      byTaskRepeat.set(taskRepeat, members);
      for (const expected of evalScoreMeasures(item.task, { width: 0, height: 0 })) {
        const actual = record?.modelRefusal ? undefined : record?.measures?.find(check => check.id === expected.id);
        const totals = measurements.get(expected.kind) ?? { observed: 0, scores: [] };
        if (actual?.value != null) totals.observed++;
        totals.scores.push(actual?.score ?? 0);
        measurements.set(expected.kind, totals);
      }
    }
    const runs = [...byTaskRepeat.values()];
    const judge = (row: ScoreTrial) => !row.record?.modelRefusal && row.record?.judge?.error === null ? row.record.judge : null;
    const drafts = rows.flatMap(({ record }) => record?.firstDraftMs == null ? [] : [record.firstDraftMs]);
    const rubricFractions = runs.map(members => mean(members.map(row =>
      (judge(row)?.checks.filter(check => check.pass).length ?? 0) / row.item.task.rubric.length)));
    const accountedMicros = rows.reduce((sum, { record }) =>
      sum + (record?.settledImageMicros ?? 0) + (record?.heldImageMicros ?? 0) + (record?.judge?.settledMicros ?? 0), 0);
    return {
      cohort, family, trials: runs.length,
      recorded: runs.filter(members => members.every(row => row.record)).length,
      judged: runs.filter(members => members.every(row => judge(row))).length,
      passes: runs.filter(members => members.every(row => judge(row)?.overallPass)).length,
      meanRubric: mean(rubricFractions),
      measured: Object.fromEntries([...measurements].sort(([a], [b]) => a.localeCompare(b))
        .map(([name, { observed, scores }]) => [name, { checks: scores.length, observed, mean: mean(scores) }])),
      drafts: drafts.length,
      medianDraftMs: median(drafts),
      accountedMicros,
    };
  }).sort((a, b) => COHORT_ORDER.indexOf(a.cohort) - COHORT_ORDER.indexOf(b.cohort) || a.family.localeCompare(b.family));
}

export async function scoreCohortDigest(tasks: readonly EvalTaskDefinition[], photoRoot: string, nearMissRoot: string | null): Promise<string> {
  const digest = createHash('sha256').update(JSON.stringify(tasks));
  const loaded = new Set<string>();
  for (const task of tasks) {
    const paths = [...task.photoPaths, ...(task.referencePhotoPaths ?? [])].map(path => resolveEvalPhotoPath(path, photoRoot));
    const prior = nearMissPath(task, nearMissRoot);
    if (prior) paths.push(prior);
    for (const path of paths) {
      if (loaded.has(path)) continue;
      loaded.add(path);
      digest.update(createHash('sha256').update(await readFile(path)).digest());
    }
  }
  return digest.digest('hex');
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isFraction = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;

export function parseScoreBaseline(raw: unknown, protocol: string, digest: string, expected: readonly FamilyScore[]): EvalScore {
  if (!isRecord(raw) || raw.version !== 1 || raw.protocol !== protocol || raw.cohortDigest !== digest
    || typeof raw.revision !== 'string' || !/^[a-f0-9]{40}$/.test(raw.revision)
    || !Array.isArray(raw.families) || raw.families.length !== expected.length) {
    throw new Error('Baseline does not match the scoring protocol and fixture bytes.');
  }
  const baseline = raw.families;
  for (const row of expected) {
    const matches = baseline.filter(other => isRecord(other) && other.cohort === row.cohort && other.family === row.family);
    const other = matches[0];
    if (matches.length !== 1 || !isRecord(other) || other.trials !== row.trials || other.recorded !== row.trials
      || !isCount(other.judged) || other.judged > row.trials || !isCount(other.passes) || other.passes > other.judged
      || !isFraction(other.meanRubric) || !isCount(other.accountedMicros) || !isCount(other.drafts)
      || (other.drafts === 0 ? other.medianDraftMs !== null
        : typeof other.medianDraftMs !== 'number' || !Number.isFinite(other.medianDraftMs) || other.medianDraftMs < 0)
      || !isRecord(other.measured) || Object.keys(other.measured).length !== Object.keys(row.measured).length) {
      throw new Error('Baseline has incomplete or invalid family totals.');
    }
    for (const [kind, metric] of Object.entries(row.measured)) {
      const observed = other.measured[kind];
      if (!isRecord(observed) || observed.checks !== metric.checks || !isCount(observed.observed)
        || observed.observed > metric.checks || !isFraction(observed.mean)) {
        throw new Error('Baseline has incomplete or invalid measured checks.');
      }
    }
  }
  return raw as unknown as EvalScore;
}

export function formatFamilyScores(families: readonly FamilyScore[], baseline?: EvalScore): string {
  const baselineRows = new Map(baseline?.families.map(row => [key(row), row]));
  const diff = (value: number, prior: number | undefined, digits: number) =>
    prior === undefined ? '' : ` (${value >= prior ? '+' : '−'}${Math.abs(value - prior).toFixed(digits)})`;
  const seconds = (ms: number | null) => ms === null ? undefined : ms / 1000;
  const dollars = (row: FamilyScore) => row.accountedMicros / row.trials / 1_000_000;
  return [
    ...(baseline ? [`Baseline ${baseline.revision}. Parentheses show current minus baseline.`, ''] : []),
    '| Cohort | Family | Pass / planned (judged) | Mean rubric | Measured means (observed / planned) | Median first draft s (count) | USD / task |',
    '| --- | --- | ---: | ---: | --- | ---: | ---: |',
    ...families.map(row => {
      const prior = baselineRows.get(key(row));
      const measured = Object.entries(row.measured).map(([kind, metric]) =>
        `${kind} ${metric.mean.toFixed(3)}${diff(metric.mean, prior?.measured[kind]?.mean, 3)} [${metric.observed}/${metric.checks}]`).join(', ');
      const draftSeconds = seconds(row.medianDraftMs);
      const draft = draftSeconds === undefined ? '—' : draftSeconds.toFixed(2)
        + diff(draftSeconds, prior ? seconds(prior.medianDraftMs) : undefined, 2);
      const usd = dollars(row);
      return `| ${row.cohort} | ${row.family} | ${row.passes}/${row.trials}${diff(row.passes, prior?.passes, 0)} [${row.judged}] | ${row.meanRubric.toFixed(3)}${diff(row.meanRubric, prior?.meanRubric, 3)} | ${measured || '—'} | ${draft} [${row.drafts}] | ${usd.toFixed(6)}${diff(usd, prior ? dollars(prior) : undefined, 6)} |`;
    }),
  ].join('\n') + '\n';
}
