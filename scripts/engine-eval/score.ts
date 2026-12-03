import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { normalize } from 'node:path';
import { isRecord } from '@/lib/guards';
import type { EvalMeasure } from './measures';
import type { EvalReportTrial } from './report';
import { evalTaskPhotoCount, evalTaskSplit, isFreshHoldout, isRetiredHoldout } from './taskSets';
import { nearMissPath, resolveEvalPhotoPath } from './tasks';
import type { EvalTaskDefinition, EvalTaskRunRecord, EvalTaskSplit } from './types';

type Family = EvalTaskDefinition['category'];
export type ScoreCohort = EvalTaskSplit | 'dev-retired-holdout' | 'heldout-fresh';
const COHORT_ORDER: readonly ScoreCohort[] = ['dev', 'dev-retired-holdout', 'heldout', 'heldout-fresh'];

export const BENCH_COHORT_REVISION = 'no-glass-v1' as const;

export const RETIRED_GLASS_DEV_TASK_IDS: ReadonlySet<string> = new Set([
  'T1-glass',
  'T13-glass-reference',
  'L-glass-easy',
  'L-glass-medium',
  'L-glass-hard',
  'H01',
  'H02',
]);

export const RETIRED_GLASS_HELDOUT_TASK_IDS: ReadonlySet<string> = new Set([
  'H26',
  'H27',
  'H28',
  'H29',
  'H30',
]);

export const RETIRED_GLASS_TASK_IDS: ReadonlySet<string> = new Set([
  ...RETIRED_GLASS_DEV_TASK_IDS,
  ...RETIRED_GLASS_HELDOUT_TASK_IDS,
]);

export const isRetiredGlassTaskId = (taskId: string): boolean => RETIRED_GLASS_TASK_IDS.has(taskId);
export const isRetiredGlassRunKey = (runKey: string): boolean => RETIRED_GLASS_TASK_IDS.has(runKey.split('__')[0]!);
export const isRetiredEvalFamily = (category: string): boolean => category === 'glass';

export function isLegacyGlassScore(raw: unknown): boolean {
  return isRecord(raw) && Array.isArray(raw.families)
    && raw.families.some(row => isRecord(row) && row.family === 'glass');
}

function normalizeProtocolForCompare(
  protocol: string,
  options: { readonly stripCohortRevision?: boolean; readonly stripAgyVersion?: boolean; readonly stripImageService?: boolean },
): string | null {
  try {
    const parsed: unknown = JSON.parse(protocol);
    if (!isRecord(parsed)) return null;
    if (options.stripCohortRevision && parsed.cohortRevision !== BENCH_COHORT_REVISION) return null;
    const copy: Record<string, unknown> = { ...parsed };
    if (options.stripCohortRevision) delete copy.cohortRevision;
    if (options.stripAgyVersion) delete copy.agy;
    if (options.stripImageService) {
      delete copy.imageProvider;
      delete copy.imageModel;
      delete copy.imageCostMicros;
    }
    return JSON.stringify(copy);
  } catch {
    return null;
  }
}

/**
 * Matches a baseline archive's protocol against the active scoring protocol.
 * Older glass-inclusive archives (A2, N1, A3) omit `cohortRevision: 'no-glass-v1'`
 * while still matching every other protocol field byte-for-byte.
 * Informational frontier-lite runs may additionally ignore `agy` CLI patch drift
 * (and image-service fields when explicitly run with `--image-provider none`)
 * when pairing against an older N1 archive.
 */
export function matchesBaselineProtocol(
  archiveProtocol: string,
  expectedProtocol: string,
  legacyGlassArchive = false,
  options?: { readonly allowAgyPatchDrift?: boolean; readonly allowImageServiceOff?: boolean },
): boolean {
  if (archiveProtocol === expectedProtocol) return true;
  const allowAgyPatchDrift = options?.allowAgyPatchDrift === true;
  const allowImageServiceOff = options?.allowImageServiceOff === true;
  if (legacyGlassArchive) {
    const legacyExpected = normalizeProtocolForCompare(expectedProtocol, { stripCohortRevision: true });
    if (legacyExpected !== null && archiveProtocol === legacyExpected) return true;
  }
  if (!allowAgyPatchDrift && !allowImageServiceOff) return false;
  const normArchive = normalizeProtocolForCompare(archiveProtocol, {
    stripAgyVersion: allowAgyPatchDrift,
    stripImageService: allowImageServiceOff,
  });
  const normExpected = normalizeProtocolForCompare(expectedProtocol, {
    stripCohortRevision: legacyGlassArchive,
    stripAgyVersion: allowAgyPatchDrift,
    stripImageService: allowImageServiceOff,
  });
  return normArchive !== null && normExpected !== null && normArchive === normExpected;
}

export function matchesBaselineCohortDigest(
  archiveDigest: string | undefined, expectedDigest: string | undefined, legacyGlassArchive = false,
): boolean {
  if (expectedDigest === undefined) return true;
  if (archiveDigest === undefined) return false;
  return archiveDigest === expectedDigest || legacyGlassArchive;
}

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

interface RubricTotals {
  readonly trials: number;
  readonly recorded: number;
  readonly judged: number;
  readonly passes: number;
  readonly meanRubric: number;
  readonly delivered: number;
  readonly deliveredMeanRubric: number | null;
}

export interface CohortScore extends RubricTotals {
  readonly cohort: ScoreCohort;
}

export interface FamilyScore extends CohortScore {
  readonly family: Family;
  readonly measured: Readonly<Record<string, MetricTotal>>;
  readonly drafts: number;
  readonly medianDraftMs: number | null;
  readonly accountedMicros: number;
}

export interface EvalScore {
  readonly version: 2;
  readonly revision: string;
  readonly protocol: string;
  readonly cohortDigest: string;
  readonly receiptDigest: string;
  readonly devCohortDigest?: string;
  readonly devReceiptDigest?: string;
  readonly devDispatchDigest?: string;
  readonly cohorts: readonly CohortScore[];
  readonly families: readonly FamilyScore[];
  readonly legacyGlassArchive?: true;
}

type ScoreItem = EvalReportTrial['item'];
type ScoreTrial = Pick<EvalReportTrial, 'item'> & {
  readonly record: Pick<EvalTaskRunRecord, 'resultFile' | 'judge' | 'measures' | 'modelRefusal' | 'firstDraftMs' | 'settledImageMicros' | 'heldImageMicros'> | null;
};

export const MAX_SCORE_REFUSAL_PERCENT = 5;

export function scoreRefusalSummary(trials: readonly { readonly record: Pick<EvalTaskRunRecord, 'modelRefusal'> | null }[]) {
  const count = trials.filter(({ record }) => record?.modelRefusal).length;
  return { count, planned: trials.length, invalid: count * 100 > trials.length * MAX_SCORE_REFUSAL_PERCENT };
}

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const key = (row: FamilyScore) => `${row.cohort}/${row.family}`;

function usableJudge(row: ScoreTrial) {
  const { record } = row;
  return record?.resultFile && !record.modelRefusal && record.judge?.error === null ? record.judge : null;
}

export interface RubricObservation {
  readonly rubric: number;
  readonly delivered: boolean;
  readonly judged: boolean;
  readonly pass: boolean;
}

function rubricObservation(row: ScoreTrial): RubricObservation | null {
  if (!row.record) return null;
  const judge = usableJudge(row);
  const passed = new Set(judge?.checks.filter(check => check.pass).map(check => check.id));
  return {
    rubric: row.item.task.rubric.filter(check => passed.has(check.id)).length / row.item.task.rubric.length,
    delivered: Boolean(row.record.resultFile),
    judged: judge !== null,
    pass: judge?.overallPass ?? false,
  };
}

export function scoreRubricReceipts(trials: readonly ScoreTrial[]): ReadonlyMap<string, RubricObservation> {
  return new Map(trials.flatMap(row => {
    if (row.item.task.status === 'quarantined' || isRetiredEvalFamily(row.item.task.category)) return [];
    const observation = rubricObservation(row);
    return observation ? [[row.item.runKey, observation] as const] : [];
  }));
}

export function rubricReceiptDigest(observations: ReadonlyMap<string, RubricObservation>): string {
  const ordered = [...observations].sort(([a], [b]) => a.localeCompare(b));
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
}

function rubricTotals(observations: readonly (RubricObservation | null)[]): RubricTotals {
  const delivered = observations.flatMap(row => row?.delivered ? [row.rubric] : []);
  return {
    trials: observations.length,
    recorded: observations.filter(Boolean).length,
    judged: observations.filter(row => row?.judged).length,
    passes: observations.filter(row => row?.pass).length,
    meanRubric: observations.length ? mean(observations.map(row => row?.rubric ?? 0)) : 0,
    delivered: delivered.length,
    deliveredMeanRubric: delivered.length ? mean(delivered) : null,
  };
}

function scoreCohorts(item: ScoreItem): readonly ScoreCohort[] {
  const cohorts: ScoreCohort[] = [evalTaskSplit(item.task)];
  if (isRetiredHoldout(item.task)) cohorts.push('dev-retired-holdout');
  if (isFreshHoldout(item.task)) cohorts.push('heldout-fresh');
  return cohorts;
}

export function summarizeCohortScores(items: readonly ScoreItem[], observations: ReadonlyMap<string, RubricObservation>): readonly CohortScore[] {
  return COHORT_ORDER.flatMap(cohort => {
    const rows = items.filter(item => item.task.status === 'frontier'
      && !isRetiredEvalFamily(item.task.category) && scoreCohorts(item).includes(cohort));
    return rows.length ? [{ cohort, ...rubricTotals(rows.map(item => observations.get(item.runKey) ?? null)) }] : [];
  });
}

function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2;
}

export function summarizeFamilyScores(
  trials: readonly ScoreTrial[], accountedByTrial?: ReadonlyMap<string, number>,
): readonly FamilyScore[] {
  const groups = new Map<string, { cohort: ScoreCohort; family: Family; trials: ScoreTrial[] }>();
  for (const trial of trials) {
    const { task } = trial.item;
    if (task.status === 'quarantined' || isRetiredEvalFamily(task.category)) continue;
    for (const cohort of scoreCohorts(trial.item)) {
      const id = `${cohort}/${task.category}`;
      const group = groups.get(id) ?? { cohort, family: task.category, trials: [] };
      group.trials.push(trial);
      groups.set(id, group);
    }
  }
  return [...groups.values()].map(({ cohort, family, trials: rows }) => {
    const measurements = new Map<string, { observed: number; scores: number[] }>();
    for (const row of rows) {
      const { item, record } = row;
      for (const expected of evalScoreMeasures(item.task, { width: 0, height: 0 })) {
        const actual = record?.modelRefusal ? undefined : record?.measures?.find(check => check.id === expected.id);
        const totals = measurements.get(expected.kind) ?? { observed: 0, scores: [] };
        if (actual?.value != null) totals.observed++;
        totals.scores.push(actual?.score ?? 0);
        measurements.set(expected.kind, totals);
      }
    }
    const drafts = rows.flatMap(({ record }) => record?.firstDraftMs == null ? [] : [record.firstDraftMs]);
    const accountedMicros = rows.reduce((sum, { item, record }) => sum + (accountedByTrial?.get(item.runKey)
      ?? ((record?.settledImageMicros ?? 0) + (record?.heldImageMicros ?? 0) + (record?.judge?.settledMicros ?? 0))), 0);
    return {
      cohort, family, ...rubricTotals(rows.map(rubricObservation)),
      measured: Object.fromEntries([...measurements].sort(([a], [b]) => a.localeCompare(b))
        .map(([name, { observed, scores }]) => [name, { checks: scores.length, observed, mean: mean(scores) }])),
      drafts: drafts.length,
      medianDraftMs: median(drafts),
      accountedMicros,
    };
  }).sort((a, b) => COHORT_ORDER.indexOf(a.cohort) - COHORT_ORDER.indexOf(b.cohort) || a.family.localeCompare(b.family));
}

export interface PairedEstimate {
  readonly difference: number;
  readonly photos: number;
  readonly interval: readonly [number, number] | null;
  readonly detectableDifference: number | null;
}

export type PairedPowerLabel = 'below MDE' | 'inconclusive' | 'resolved';

const BOOTSTRAP_SAMPLES = 10_000;
// Normal approximation for 80% power at a two-sided 10% significance level.
export const DETECTABLE_DIFFERENCE_MULTIPLIER = 1.644853627 + 0.841621234;

// t(0.95, df) + t(0.80, df). With six to ten photos the normal value understates the detectable
// difference by 9-18%, enough to call noise a resolved win.
const STUDENT_T_MULTIPLIERS: readonly (readonly [df: number, multiplier: number])[] = [
  [1, 7.690133], [2, 3.980646], [3, 3.331836], [4, 3.072811], [5, 2.934592], [6, 2.848884], [7, 2.790608],
  [8, 2.748438], [9, 2.716517], [10, 2.691519], [11, 2.671415], [12, 2.654897], [13, 2.641085], [14, 2.629365],
  [15, 2.619295], [16, 2.610551], [17, 2.602886], [18, 2.596112], [19, 2.590083], [20, 2.584683], [21, 2.579817],
  [22, 2.575410], [23, 2.571401], [24, 2.567738], [25, 2.564377], [26, 2.561283], [27, 2.558426], [28, 2.555778],
  [29, 2.553319], [30, 2.551028], [40, 2.534551], [60, 2.518302], [120, 2.502278],
];

/** Detectable-difference multiplier for a paired estimate over `photos` clusters (df = photos - 1). */
export function detectableDifferenceMultiplier(photos: number): number {
  if (!Number.isFinite(photos) || photos < 2) throw new RangeError('detectableDifferenceMultiplier requires at least 2 photos.');
  const df = photos - 1;
  const last = STUDENT_T_MULTIPLIERS[STUDENT_T_MULTIPLIERS.length - 1]!;
  if (df > last[0]) return DETECTABLE_DIFFERENCE_MULTIPLIER;
  const hiIndex = STUDENT_T_MULTIPLIERS.findIndex(([knot]) => knot >= df);
  const [dfHi, mHi] = STUDENT_T_MULTIPLIERS[hiIndex]!;
  if (dfHi === df || hiIndex === 0) return mHi;
  const [dfLo, mLo] = STUDENT_T_MULTIPLIERS[hiIndex - 1]!;
  // The quantiles are close to linear in 1/df, which keeps the gap knots within 3e-5 of exact.
  const weight = (1 / df - 1 / dfLo) / (1 / dfHi - 1 / dfLo);
  return mLo + weight * (mHi - mLo);
}

/** Whether a paired estimate is large enough to read, and if so whether its interval settles the sign. */
export function pairedPowerLabel(
  estimate: Pick<PairedEstimate, 'difference' | 'interval' | 'detectableDifference'> | null | undefined,
): PairedPowerLabel | null {
  if (!estimate?.interval || estimate.detectableDifference === null) return null;
  const [low, high] = estimate.interval;
  if (Math.abs(estimate.difference) < estimate.detectableDifference) return 'below MDE';
  return low <= 0 && high >= 0 ? 'inconclusive' : 'resolved';
}

export interface PhotoDifference {
  weightedSum: number;
  weight: number;
}

export function photoDifferenceStats(clusters: readonly PhotoDifference[]) {
  const photos = clusters.length;
  if (!photos) return null;
  const weight = clusters.reduce((total, cluster) => total + cluster.weight, 0);
  const difference = clusters.reduce((total, cluster) => total + cluster.weightedSum, 0) / weight;
  if (photos < 2) return { difference, photos, standardError: null };

  // Use cluster residuals so repeated tasks on the same source do not inflate precision.
  const squaredResiduals = clusters.reduce((total, cluster) => total + (cluster.weightedSum - cluster.weight * difference) ** 2, 0);
  const standardError = Math.sqrt(squaredResiduals * photos / (photos - 1)) / weight;
  return { difference, photos, standardError };
}

export function bootstrapPhotoDifferences(byPhoto: ReadonlyMap<string, PhotoDifference>): PairedEstimate | null {
  const clusters = [...byPhoto].sort(([a], [b]) => a.localeCompare(b)).map(([, cluster]) => cluster);
  const stats = photoDifferenceStats(clusters);
  if (!stats) return null;
  const { difference, photos, standardError } = stats;
  if (standardError === null) return { difference, photos, interval: null, detectableDifference: null };
  let seed = 60984;
  const samples = Array.from({ length: BOOTSTRAP_SAMPLES }, () => {
    let sum = 0;
    let sampledWeight = 0;
    for (let i = 0; i < photos; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const sampled = clusters[Math.floor(seed / 2 ** 32 * photos)]!;
      sum += sampled.weightedSum;
      sampledWeight += sampled.weight;
    }
    return sum / sampledWeight;
  }).sort((a, b) => a - b);
  return {
    difference,
    photos,
    interval: [samples[Math.floor((samples.length - 1) * 0.05)]!, samples[Math.ceil((samples.length - 1) * 0.95)]!],
    detectableDifference: standardError * detectableDifferenceMultiplier(photos),
  };
}

export function pairedPhotoDifferences(
  items: readonly ScoreItem[],
  baseline: ReadonlyMap<string, RubricObservation>,
  candidate: ReadonlyMap<string, RubricObservation>,
  deliveredOnly: boolean,
): ReadonlyMap<string, PhotoDifference> {
  const byRequest = new Map<string, { photo: string; taskPhotoWeight: number; repeatDifferences: number[] }>();
  for (const item of items) {
    const before = baseline.get(item.runKey);
    const after = candidate.get(item.runKey);
    if (!before || !after || (deliveredOnly && !(before.delivered && after.delivered))) continue;
    const requestKey = `${item.task.id}/${item.photoIndex}`;
    const request = byRequest.get(requestKey) ?? {
      photo: normalize(item.task.photoPaths[item.photoIndex]!),
      taskPhotoWeight: 1 / evalTaskPhotoCount(item.task),
      repeatDifferences: [],
    };
    request.repeatDifferences.push(after.rubric - before.rubric);
    byRequest.set(requestKey, request);
  }
  const byPhoto = new Map<string, PhotoDifference>();
  for (const { photo, taskPhotoWeight, repeatDifferences } of byRequest.values()) {
    const cluster = byPhoto.get(photo) ?? { weightedSum: 0, weight: 0 };
    cluster.weightedSum += taskPhotoWeight * mean(repeatDifferences);
    cluster.weight += taskPhotoWeight;
    byPhoto.set(photo, cluster);
  }
  return byPhoto;
}

export function compareRubricScores(
  items: readonly ScoreItem[],
  baseline: ReadonlyMap<string, RubricObservation>,
  candidate: ReadonlyMap<string, RubricObservation>,
  includeFamilies = true,
) {
  return COHORT_ORDER.flatMap(cohort => {
    const rows = items.filter(item => item.task.status === 'frontier'
      && !isRetiredEvalFamily(item.task.category) && scoreCohorts(item).includes(cohort));
    if (!rows.length) return [];
    const matched = rows.filter(item => baseline.has(item.runKey) && candidate.has(item.runKey));
    const estimate = (sample: readonly ScoreItem[], deliveredOnly: boolean) =>
      bootstrapPhotoDifferences(pairedPhotoDifferences(sample, baseline, candidate, deliveredOnly));
    const families = includeFamilies
      ? [...new Set(matched.map(item => item.task.category).filter(family => !isRetiredEvalFamily(family)))].sort()
      : [];
    return [{
      cohort,
      matched: matched.length,
      planned: rows.length,
      baseline: rubricTotals(matched.map(item => baseline.get(item.runKey)!)),
      candidate: rubricTotals(matched.map(item => candidate.get(item.runKey)!)),
      allRequests: estimate(matched, false),
      bothDelivered: estimate(matched, true),
      familyRegressions: families.flatMap(family => {
        const result = estimate(matched.filter(item => item.task.category === family), false);
        return result?.interval && result.interval[1] < 0 ? [{ family, ...result }] : [];
      }),
    }];
  });
}

const formatRubric = (value: number | null) => value === null ? '—' : value.toFixed(4);

export function formatPairedRubricScores(comparisons: ReturnType<typeof compareRubricScores>): string {
  const interval = (estimate: PairedEstimate | null) => estimate?.interval
    ? `[${formatRubric(estimate.interval[0])}, ${formatRubric(estimate.interval[1])}]`
    : 'unavailable';
  return comparisons.map(row => {
    const bounds = row.allRequests?.interval;
    const power = pairedPowerLabel(row.allRequests);
    const verdict = !bounds || power === null ? 'Insufficient photo pairs'
      : power === 'below MDE' ? 'Below MDE: do not call a win or loss'
        : power === 'resolved' && bounds[0] > 0 ? 'Improvement detected'
          : power === 'resolved' && bounds[1] < 0 ? 'Regression detected' : 'Inconclusive';
    return [
      `### ${row.cohort} paired rubric (${row.matched}/${row.planned} photo trials paired)`,
      '| Arm | All requests | Delivered only |',
      '| --- | ---: | ---: |',
      ...([['Baseline', row.baseline], ['Candidate', row.candidate]] as const).map(([label, arm]) =>
        `| ${label} | ${formatRubric(arm.trials ? arm.meanRubric : null)} [${arm.trials}] | ${formatRubric(arm.deliveredMeanRubric)} [${arm.delivered}] |`),
      '',
      'The table shows photo-trial means and counts. Paired differences give each manifest task equal planned weight.',
      `All-request paired difference ${formatRubric(row.allRequests?.difference ?? null)}, 90% interval ${interval(row.allRequests)}, ${row.allRequests?.photos ?? 0} distinct photos.`,
      `Both-delivered paired difference ${formatRubric(row.bothDelivered?.difference ?? null)}, 90% interval ${interval(row.bothDelivered)}, ${row.bothDelivered?.photos ?? 0} distinct photos.`,
      `Approximate detectable all-request difference at 80% power from observed paired variance is ${formatRubric(row.allRequests?.detectableDifference ?? null)} rubric points.`,
      `**Verdict** ${verdict}.`,
      ...(row.familyRegressions.length ? [
        `Family regression alarms · ${row.familyRegressions.map(family => `${family.family} ${interval(family)}`).join(', ')}.`,
      ] : []),
    ].join('\n');
  }).join('\n\n') + '\n';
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

function hasCompleteRubricTotals(value: Record<string, unknown>, trials: number): boolean {
  return value.trials === trials && value.recorded === trials
    && isCount(value.delivered) && value.delivered <= trials
    && isCount(value.judged) && value.judged <= value.delivered
    && isCount(value.passes) && value.passes <= value.judged
    && isFraction(value.meanRubric)
    && (value.delivered === 0 ? value.deliveredMeanRubric === null : isFraction(value.deliveredMeanRubric));
}

const clampUnitRounding = (value: number): number =>
  value < 0 && value > -1e-12 ? 0 : value > 1 && value < 1 + 1e-12 ? 1 : value;

/**
 * Projects a legacy glass-inclusive archive's cohort totals to the active non-glass cohorts
 * by subtracting each cohort's archived `glass` family totals. Returns null if malformed.
 */
export function projectLegacyCohortTotals(
  cohorts: readonly unknown[], families: readonly unknown[],
): readonly Record<string, unknown>[] | null {
  const projected: Record<string, unknown>[] = [];
  for (const row of cohorts) {
    if (!isRecord(row) || typeof row.cohort !== 'string') return null;
    const glassRows = families.filter(candidate =>
      isRecord(candidate) && candidate.cohort === row.cohort && candidate.family === 'glass');
    if (glassRows.length > 1) return null;
    const glass = glassRows[0];
    if (!glass) {
      projected.push(row);
      continue;
    }
    if (!isRecord(glass) || !isCount(row.trials) || !isCount(glass.trials) || !hasCompleteRubricTotals(row, row.trials)
      || !hasCompleteRubricTotals(glass, glass.trials)) {
      return null;
    }
    const trials = row.trials - glass.trials;
    const recorded = (row.recorded as number) - (glass.recorded as number);
    const judged = (row.judged as number) - (glass.judged as number);
    const passes = (row.passes as number) - (glass.passes as number);
    const delivered = (row.delivered as number) - (glass.delivered as number);
    if (trials < 0 || recorded < 0 || judged < 0 || passes < 0 || delivered < 0) return null;
    const meanRubric = trials > 0
      ? clampUnitRounding(((row.meanRubric as number) * row.trials - (glass.meanRubric as number) * glass.trials) / trials)
      : 0;
    const deliveredMeanRubric = delivered > 0
      ? clampUnitRounding((((row.deliveredMeanRubric as number | null) ?? 0) * (row.delivered as number)
        - ((glass.deliveredMeanRubric as number | null) ?? 0) * (glass.delivered as number)) / delivered)
      : null;
    if (!isFraction(meanRubric) || (delivered > 0 && !isFraction(deliveredMeanRubric))) return null;
    projected.push({
      cohort: row.cohort, trials, recorded, judged, passes, meanRubric, delivered, deliveredMeanRubric,
    });
  }
  return projected;
}

export function parseScoreBaseline(
  raw: unknown, protocol: string, digest: string, expected: readonly FamilyScore[],
): EvalScore {
  const legacyGlass = isLegacyGlassScore(raw);
  if (!isRecord(raw) || raw.version !== 2 || typeof raw.protocol !== 'string' || typeof raw.cohortDigest !== 'string'
    || !matchesBaselineProtocol(raw.protocol, protocol, legacyGlass)
    || !matchesBaselineCohortDigest(raw.cohortDigest, digest, legacyGlass)
    || typeof raw.revision !== 'string' || !/^[a-f0-9]{40}$/.test(raw.revision)
    || typeof raw.receiptDigest !== 'string' || !/^[a-f0-9]{64}$/.test(raw.receiptDigest) || !Array.isArray(raw.cohorts)
    || !Array.isArray(raw.families)) {
    throw new Error('Baseline does not match the scoring protocol and fixture bytes.');
  }
  const baseline = legacyGlass
    ? raw.families.filter(row => !isRecord(row) || row.family !== 'glass')
    : raw.families;
  if (baseline.length !== expected.length) {
    throw new Error('Baseline does not match the scoring protocol and fixture bytes.');
  }
  for (const row of expected) {
    const matches = baseline.filter(other => isRecord(other) && other.cohort === row.cohort && other.family === row.family);
    const other = matches[0];
    if (matches.length !== 1 || !isRecord(other) || !hasCompleteRubricTotals(other, row.trials)
      || !isCount(other.accountedMicros) || !isCount(other.drafts)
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
  const expectedCohorts = COHORT_ORDER.flatMap(cohort => {
    const trials = expected.filter(row => row.cohort === cohort).reduce((total, row) => total + row.trials, 0);
    return trials ? [{ cohort, trials }] : [];
  });
  const cohorts = legacyGlass ? projectLegacyCohortTotals(raw.cohorts, raw.families) : raw.cohorts;
  if (!cohorts || cohorts.length !== expectedCohorts.length || expectedCohorts.some(({ cohort, trials }) => {
    const matches = cohorts.filter(row => isRecord(row) && row.cohort === cohort);
    return matches.length !== 1 || !hasCompleteRubricTotals(matches[0], trials);
  })) {
    throw new Error('Baseline has incomplete or invalid cohort totals.');
  }
  if (legacyGlass) {
    return {
      ...(raw as unknown as EvalScore),
      cohorts: cohorts as unknown as readonly CohortScore[],
      families: baseline as unknown as readonly FamilyScore[],
      legacyGlassArchive: true,
    };
  }
  return raw as unknown as EvalScore;
}

export function formatCohortScores(cohorts: readonly CohortScore[]): string {
  return [
    '| Cohort | All requests mean rubric (recorded / planned) | Delivered only mean rubric (count) |',
    '| --- | ---: | ---: |',
    ...cohorts.map(row => `| ${row.cohort} | ${formatRubric(row.meanRubric)} [${row.recorded}/${row.trials}] | ${formatRubric(row.deliveredMeanRubric)} [${row.delivered}] |`),
  ].join('\n') + '\n';
}

export function formatFamilyScores(families: readonly FamilyScore[], baseline?: EvalScore): string {
  const baselineRows = new Map(baseline?.families.map(row => [key(row), row]));
  const diff = (value: number, prior: number | undefined, digits: number) =>
    prior === undefined ? '' : ` (${value >= prior ? '+' : '−'}${Math.abs(value - prior).toFixed(digits)})`;
  const seconds = (ms: number | null) => ms === null ? undefined : ms / 1000;
  const dollars = (row: FamilyScore) => row.accountedMicros / row.trials / 1_000_000;
  return [
    ...(baseline ? [`Baseline ${baseline.revision}. Parentheses show current minus baseline.`, ''] : []),
    '| Cohort | Family | Pass / planned (judged) | All requests mean rubric | Delivered only mean rubric (count) | Measured means (observed / planned) | Median first draft s (count) | USD / photo trial |',
    '| --- | --- | ---: | ---: | ---: | --- | ---: | ---: |',
    ...families.map(row => {
      const prior = baselineRows.get(key(row));
      const measured = Object.entries(row.measured).map(([kind, metric]) =>
        `${kind} ${metric.mean.toFixed(3)}${diff(metric.mean, prior?.measured[kind]?.mean, 3)} [${metric.observed}/${metric.checks}]`).join(', ');
      const draftSeconds = seconds(row.medianDraftMs);
      const draft = draftSeconds === undefined ? '—' : draftSeconds.toFixed(2)
        + diff(draftSeconds, prior ? seconds(prior.medianDraftMs) : undefined, 2);
      const usd = dollars(row);
      const delivered = formatRubric(row.deliveredMeanRubric)
        + (row.deliveredMeanRubric === null ? '' : diff(row.deliveredMeanRubric, prior?.deliveredMeanRubric ?? undefined, 4));
      return `| ${row.cohort} | ${row.family} | ${row.passes}/${row.trials}${diff(row.passes, prior?.passes, 0)} [${row.judged}] | ${row.meanRubric.toFixed(3)}${diff(row.meanRubric, prior?.meanRubric, 3)} | ${delivered} [${row.delivered}] | ${measured || '—'} | ${draft} [${row.drafts}] | ${usd.toFixed(6)}${diff(usd, prior ? dollars(prior) : undefined, 6)} |`;
    }),
  ].join('\n') + '\n';
}
